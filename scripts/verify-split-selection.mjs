// Fase 10: verificación numérica de `extractBySelection` («Aplicar corte»).
// Headless: importa el módulo REAL de geometría (sin WASM ni motor), así que
// lo que se mide es exactamente lo que ejecuta la app.
//
// Se exige:
//  1. Sin holgura, vol(extraído) + vol(resto) == vol(original)  (conservación)
//  2. vol(extraído) ≈ área × profundidad                        (geometría)
//  3. Ambos sólidos son válidos (status NoError) y no están vacíos
//  4. La holgura ensancha el hueco: vol(resto) baja, el extraído no cambia
//  5. Profundidades distintas dan volúmenes distintos (el paráctor manda)
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import Manifold from "manifold-3d";
import {
  bakedWorldGeometry,
  extractBySelection,
  geometryToManifold,
} from "../src/lib/three/manifold-core.ts";

const mod = await Manifold();
mod.setup();

/** Caja de `size` centrada, indexada y soldada (como tras la carga real). */
function box(size) {
  const g = new THREE.BoxGeometry(size, size, size);
  const nonIdx = g.toNonIndexed();
  nonIdx.deleteAttribute("normal");
  nonIdx.deleteAttribute("uv");
  const w = mergeVertices(nonIdx, 1e-4);
  w.computeVertexNormals();
  g.dispose();
  nonIdx.dispose();
  return w;
}

/** Selecciona las caras cuya normal media apunte +Z (la tapa de arriba). */
function topFaces(geo) {
  const pos = geo.attributes.position;
  const index = geo.index;
  const n = index.count / 3;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const out = new Set();
  for (let f = 0; f < n; f++) {
    a.fromBufferAttribute(pos, index.getX(f * 3));
    b.fromBufferAttribute(pos, index.getX(f * 3 + 1));
    c.fromBufferAttribute(pos, index.getX(f * 3 + 2));
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    nrm.crossVectors(ab, ac).normalize();
    if (nrm.z > 0.9) out.add(f);
  }
  return out;
}

const SIZE = 20; // caja de 20 mm -> 8000 mm³
const geo = box(SIZE);
const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
const faces = topFaces(geo);

console.log(`caja de ${SIZE} mm`);
console.log(
  `  caras totales: ${geo.index.count / 3}, caras de la tapa: ${faces.size}`,
);
console.log();

const baked = bakedWorldGeometry(mesh.geometry, mesh.matrixWorld);
const base = geometryToManifold(mod, baked);
const volOriginal = base.volume();
const areaTeorica = SIZE * SIZE;
console.log(`volumen original: ${volOriginal.toFixed(3)} mm³`);
console.log(
  `área de la tapa:   ${areaTeorica} mm² (2 triángulos de 200 = 200 cada uno)`,
);
console.log();

const M = new THREE.Matrix4(); // identidad
let fallos = 0;
function check(label, cond, extra) {
  console.log(
    `  ${cond ? "OK   " : "FALLO"} ${label}${extra ? ` — ${extra}` : ""}`,
  );
  if (!cond) fallos++;
}

// --- 1 y 2: conservación exacta y volumen = área × profundidad -------------
console.log("1) Sin holgura: conservación de volumen y área × profundidad");
for (const depth of [1, 2.5, 5]) {
  const r = extractBySelection(mod, base, geo, faces, M, depth, 0);
  const vExt = r.extracted.volume();
  const vRes = r.remainder.volume();
  const suma = vExt + vRes;
  const deriva = Math.abs(suma - volOriginal) / volOriginal;
  const esperado = r.expectedVolume;
  const errArea = Math.abs(vExt - esperado) / esperado;
  console.log(
    `  profundidad ${String(depth).padStart(4)} mm → ` +
      `extraído ${vExt.toFixed(3)} (esperado ${esperado.toFixed(3)}) · ` +
      `resto ${vRes.toFixed(3)} · suma ${suma.toFixed(3)}`,
  );
  check(
    `  profundidad ${depth}: vol extraído == área × prof`,
    errArea < 0.02,
    `error ${(errArea * 100).toFixed(2)}%`,
  );
  check(
    `  profundidad ${depth}: extraído + resto == original`,
    deriva < 1e-6,
    `deriva ${(deriva * 100).toExponential(2)}%`,
  );
  check(
    `  profundidad ${depth}: ambos sólidos NoError`,
    r.extracted.status() === "NoError" && r.remainder.status() === "NoError",
    `${r.extracted.status()} / ${r.remainder.status()}`,
  );
}

// --- 4: la holgura ensancha el hueco --------------------------------------
console.log("\n2) La holgura ensancha el hueco (profundidad 2 mm)");
const baseVolCut = extractBySelection(mod, base, geo, faces, M, 2, 0);
for (const clearance of [0.05, 0.2, 0.5]) {
  const r = extractBySelection(mod, base, geo, faces, M, 2, clearance);
  const vExt = r.extracted.volume();
  const vRes = r.remainder.volume();
  console.log(
    `  holgura ${String(clearance).padStart(4)} mm → ` +
      `extraído ${vExt.toFixed(3)} (sin holgura: ${baseVolCut.extracted.volume().toFixed(3)}) · ` +
      `resto ${vRes.toFixed(3)} (sin holgura: ${baseVolCut.remainder.volume().toFixed(3)})`,
  );
  check(
    `  holgura ${clearance}: la pieza extraída NO cambia de tamaño`,
    Math.abs(vExt - baseVolCut.extracted.volume()) < 1e-6,
  );
  check(
    `  holgura ${clearance}: el resto pierde material (hueco mayor)`,
    vRes < baseVolCut.remainder.volume() - 1e-6,
  );
}

// --- 5: el parámetro manda ------------------------------------------------
console.log("\n3) La profundidad manda en el volumen extraído");
const v1 = extractBySelection(
  mod,
  base,
  geo,
  faces,
  M,
  1,
  0,
).extracted.volume();
const v4 = extractBySelection(
  mod,
  base,
  geo,
  faces,
  M,
  4,
  0,
).extracted.volume();
console.log(
  `  prof 1 mm → ${v1.toFixed(2)} mm³ · prof 4 mm → ${v4.toFixed(2)} mm³`,
);
check(
  "cuatro veces la profundidad ≈ cuatro veces el volumen",
  Math.abs(v4 / v1 - 4) < 0.05,
  `ratio ${(v4 / v1).toFixed(3)}`,
);

// --- casos límite ----------------------------------------------------------
console.log("\n4) Casos límite");
for (const [label, fn] of [
  ["profundidad 0", () => extractBySelection(mod, base, geo, faces, M, 0, 0)],
  [
    "selección vacía",
    () => extractBySelection(mod, base, geo, new Set(), M, 2, 0),
  ],
  [
    "profundidad mayor que la pieza",
    () => extractBySelection(mod, base, geo, faces, M, 999, 0),
  ],
]) {
  let msg;
  try {
    fn();
    msg = "NO lanzó (debería)";
  } catch (e) {
    msg = `lanza: ${e.message}`;
  }
  console.log(`  ${label}: ${msg}`);
}

// Volumen extraído esperado para la tapa: 400 mm² (tapa 20x20) × 2 mm.
console.log();
console.log(
  `comprobación manual: tapa ${areaTeorica} mm² × 2 mm = ${areaTeorica * 2} mm³ ` +
    `(medido ${baseVolCut.extracted.volume().toFixed(2)})`,
);

console.log();
console.log(fallos === 0 ? "RESULTADO: OK" : `RESULTADO: FALLO (${fallos})`);
process.exit(fallos === 0 ? 0 : 1);

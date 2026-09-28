// Corte COMPLETO (`splitThroughSelection`): ¿parte la pieza en dos mitades
// que encajan? Se importa el módulo real de geometría.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import Manifold from "manifold-3d";
import { patchBVH, SelectionManager } from "../src/lib/three/selection.ts";
import {
  geometryToManifold,
  splitThroughSelection,
} from "../src/lib/three/manifold-core.ts";

const mod = await Manifold();
mod.setup();
patchBVH();
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "samples");
const loader = new STLLoader();

function load(name) {
  const bytes = readFileSync(join(dir, name));
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  );
  const raw = loader.parse(ab);
  const nonIdx = raw.index ? raw.toNonIndexed() : raw;
  nonIdx.deleteAttribute("normal");
  nonIdx.deleteAttribute("uv");
  const geo = mergeVertices(nonIdx, 1e-4);
  geo.computeVertexNormals();
  return geo;
}

let fallos = 0;
const check = (label, cond, extra) => {
  console.log(
    `    ${cond ? "OK   " : "FALLO"} ${label}${extra ? ` — ${extra}` : ""}`,
  );
  if (!cond) fallos++;
};

/** Franja de caras alrededor de `eje` a la altura `y`: es lo que pintaría un
 *  usuario con Región en un corte horizontal. */
function band(geo, y, halfWidth) {
  const pos = geo.attributes.position;
  const idx = geo.index;
  const out = new Set();
  for (let f = 0; f < idx.count / 3; f++) {
    const yc =
      (pos.getY(idx.getX(f * 3)) +
        pos.getY(idx.getX(f * 3 + 1)) +
        pos.getY(idx.getX(f * 3 + 2))) /
      3;
    if (Math.abs(yc - y) < halfWidth) out.add(f);
  }
  return out;
}

const geo = load("figura.stl");
const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
const sel = new SelectionManager();
sel.ensure(mesh);
const data = sel.data(mesh);
const base = geometryToManifold(mod, geo);
const volOriginal = base.volume();

console.log("Modelo: samples/figura.stl");
console.log(
  `  ${data.faceCount} caras, volumen ${volOriginal.toFixed(1)} mm³\n`,
);

// 1) Franja a la altura del ecuador: debería partir en dos mitades iguales.
const yEq = (() => {
  geo.computeBoundingBox();
  return (geo.boundingBox.min.y + geo.boundingBox.max.y) / 2;
})();
const faces = band(geo, yEq, 4);
console.log(
  `1) Franja horizontal en y=${yEq.toFixed(1)} (${faces.size} caras)`,
);
if (faces.size === 0) {
  console.log("    la franja no cubre nada, el modelo es demasiado grueso");
  process.exit(1);
}
for (const clearance of [0, 0.1, 0.3]) {
  const r = splitThroughSelection(
    mod,
    base,
    geo,
    faces,
    new THREE.Matrix4(),
    clearance,
  );
  const vols = r.pieces.map((p) => p.volume());
  const suma = vols.reduce((a, b) => a + b, 0);
  console.log(
    `  holgura ${clearance.toFixed(2)}: ${r.pieces.length} mitades ` +
      `→ ${vols.map((v) => v.toFixed(1)).join(" / ")} mm³`,
  );
  check(
    `${clearance} mm: parte en 2`,
    r.pieces.length === 2,
    `${r.pieces.length}`,
  );
  check(
    `${clearance} mm: ambas mitades válidas`,
    r.pieces.every((p) => p.status() === "NoError" && !p.isEmpty()),
  );
  // La holgura come material: la suma tiene que BAJAR al subir la holgura.
  if (clearance > 0) {
    check(
      `${clearance} mm: el corte pierde material (holgura)`,
      suma < volOriginal,
      `suma ${suma.toFixed(1)} vs original ${volOriginal.toFixed(1)}`,
    );
  }
  if (clearance === 0) {
    check(
      "0 mm: conserva el material (corte sin pérdida)",
      Math.abs(suma - volOriginal) / volOriginal < 0.001,
      `deriva ${(((suma - volOriginal) / volOriginal) * 100).toFixed(5)}%`,
    );
    // Mitades parecidas: la franja va por el medio.
    const ratio = vols[0] / vols[1];
    check(
      "0 mm: las dos mitades son de tamaño parecido",
      ratio > 0.5 && ratio < 2,
      `ratio ${ratio.toFixed(2)}`,
    );
  }
}

// 2) Región diminuta: el plano sale casi tangente; puede no atravesar.
console.log("\n2) Región diminuta (2 caras)");
try {
  const r = splitThroughSelection(
    mod,
    base,
    geo,
    new Set([...faces].slice(0, 2)),
    new THREE.Matrix4(),
    0.2,
  );
  console.log(
    `    ${r.pieces.length} piezas: ${r.pieces
      .map((p) => p.volume().toFixed(1))
      .join(" / ")} mm³`,
  );
  check(
    "región diminuta: piezas válidas",
    r.pieces.every((p) => p.status() === "NoError" && !p.isEmpty()),
  );
} catch (e) {
  console.log(`    lanza con mensaje claro: "${e.message.slice(0, 70)}…"`);
}

console.log();
console.log(fallos === 0 ? "RESULTADO: OK" : `RESULTADO: FALLO (${fallos})`);
process.exit(fallos === 0 ? 0 : 1);

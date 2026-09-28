// Fase 9: validar `Manifold.decompose()` con números antes de cablearlo.
// Headless: manifold-3d y three no necesitan DOM.
//
// CASO DE USO: los flexis traen cabeza, patas y cuerpo como objetos separados
// dentro de un único archivo. Manifold los trata como un único sólido y
// cualquier booleano falla. `decompose()` los separa en sólidos individuales.
//
// En Node no hace falta `setWasmUrl` (el módulo encuentra el .wasm en disco);
// en el navegador sí, por el empaquetado de Vite (ver .ai/RULES.md).
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import Manifold from "manifold-3d";

const mod = await Manifold();
mod.setup();

/** Convierte BufferGeometry (indexada, en coords. mundo) -> Manifold. */
function toManifold(geo) {
  const pos = geo.attributes.position;
  const verts = new Float32Array(pos.array);
  const triVerts = geo.index
    ? new Uint32Array(geo.index.array)
    : Uint32Array.from({ length: pos.count }, (_, i) => i);
  const mesh = new mod.Mesh({ numProp: 3, vertProperties: verts, triVerts });
  mesh.merge();
  return mod.Manifold.ofMesh(mesh);
}

function box(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const nonIdx = g.toNonIndexed();
  nonIdx.deleteAttribute("normal");
  nonIdx.deleteAttribute("uv");
  const welded = mergeVertices(nonIdx, 1e-4);
  welded.computeVertexNormals();
  g.dispose();
  nonIdx.dispose();
  return welded;
}

/** Fusiona varias geometrías en UNA (el caso flexis: 3 objetos -> 1 malla). */
function mergeAll(geos) {
  let totalVerts = 0;
  for (const g of geos) totalVerts += g.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const idx = [];
  let off = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, off * 3);
    const gi = g.index;
    for (let i = 0; i < gi.count; i++) idx.push(gi.getX(i) + off);
    off += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  return out;
}

const report = [];
function check(label, geo, expectedParts) {
  const m = toManifold(geo);
  const volBefore = m.volume();
  const status = m.status();
  const parts = m.decompose();
  const volAfter = parts.reduce((s, p) => s + p.volume(), 0);
  const drift = Math.abs(volAfter - volBefore) / Math.max(volBefore, 1e-9);
  const ok =
    parts.length === expectedParts && status === "NoError" && drift < 0.001;
  report.push({
    caso: label,
    status,
    sólidos: parts.length,
    esperado: expectedParts,
    volAntes: Number(volBefore.toFixed(3)),
    volDespues: Number(volAfter.toFixed(3)),
    deriva: Number((drift * 100).toFixed(6)) + "%",
    ok,
  });
  // Volumen por parte, útil para el mensaje de la UI.
  if (parts.length > 1) {
    console.log(
      `  volúmenes por parte: ${parts
        .map((p) => p.volume().toFixed(2))
        .join(" / ")}`,
    );
  }
  return ok;
}

console.log("Manifold cargado. Verificando decompose():\n");

// 1. Una sola pieza conexa -> 1 sólido (no debe pasar nada).
check("caja única", box(10, 10, 10), 1);

// 2. Tres cajas separadas (cabeza/patas/cuerpo) fusionadas en una malla.
const flexi = mergeAll([box(10, 10, 10), box(6, 6, 6), box(4, 4, 4)]);
check("3 cajas en una malla (flexi)", flexi, 3);

// 3. Dos cajas -> 2.
check("2 cajas en una malla", mergeAll([box(8, 8, 8), box(5, 5, 5)]), 2);

// 4. El caso real: decompose DEBE arreglar un booleano que sin él falla.
//    Un tetraedro y un cubo que se solapan: la unión es un sólido único, pero
//    si estan mal cushionados-ofMesh puede dar problemas. Mejor caso: dos
//    cajas que se TOCAN justo por una cara (coincidentes) -> no es un sólido
//    válido hasta separarlas.
console.log("\ncaso extra: decompose() sobre un 'corte' con holgura");
const conHolgura = mergeAll([box(10, 10, 10), box(9.98, 10, 10)]);
const m2 = toManifold(conHolgura);
console.log("  status antes:", m2.status());
const parts2 = m2.decompose();
console.log("  sólidos tras decompose:", parts2.length);
console.log(
  "  volúmenes:",
  parts2.map((p) => p.volume().toFixed(2)).join(" / "),
);
const holguraOk = parts2.length === 2;
report.push({
  caso: "corte con holgura (2 sólidos)",
  status: m2.status(),
  sólidos: parts2.length,
  esperado: 2,
  ok: holguraOk,
});

console.log("\n=== RESUMEN ===");
for (const r of report) {
  console.log(
    `${r.ok ? "OK  " : "FALLO"} ${r.caso}: ${r.sólidos ?? r.sólidos} sólido(s) ` +
      `(esperado ${r.esperado})` +
      (r.volAntes !== undefined
        ? ` · vol ${r.volAntes} -> ${r.volDespues} (deriva ${r.deriva})`
        : ""),
  );
}
const allOk = report.every((r) => r.ok);
console.log();
console.log(allOk ? "RESULTADO: OK" : "RESULTADO: FALLO");
process.exit(allOk ? 0 : 1);

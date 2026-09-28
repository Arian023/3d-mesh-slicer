// Verificación numérica de SelectionManager.smooth(iterations) (Fase 7).
// three y three-mesh-bvh funcionan sin DOM, así que esto va headless.
//
// CASO REAL: «Suavizar» pela el borde de una región, no una malla entera.
// Con todo seleccionado no hay borde y no pelaría nada, así que aquí se
// selecciona un casquete (caras por encima de y=0), que sí tiene contorno.
// Cada pasada extrae una capa más de la frontera: el slider «Junta» debe
// controlarla.
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
// `selection.ts` solo importa `three` y `three-mesh-bvh`, así que el type
// stripping nativo de Node (>=22.6) lo carga sin transpilar nada más.
import { SelectionManager } from "../src/lib/three/selection.ts";

/** Esfera indexada y soldada: el_material que da el caso de uso. */
function buildSphere() {
  const geo = new THREE.SphereGeometry(10, 48, 32);
  const welded = mergeVertices(geo, 1e-4);
  welded.computeVertexNormals();
  geo.dispose();
  return welded;
}

const geo = buildSphere();
const faceCount = geo.index.count / 3;
console.log("malla: esfera indexada");
console.log("  caras:", faceCount, " vértices:", geo.attributes.position.count);
console.log();

/** Selecciona las caras cuyo centroide queda por encima de `cut`. */
function selectCap(sel, mesh, cut) {
  const d = sel.data(mesh);
  const pos = geo.attributes.position;
  const index = geo.index;
  d.selected = new Set();
  for (let f = 0; f < faceCount; f++) {
    const a = pos.getY(index.getX(f * 3));
    const b = pos.getY(index.getX(f * 3 + 1));
    const c = pos.getY(index.getX(f * 3 + 2));
    if ((a + b + c) / 3 > cut) d.selected.add(f);
  }
  return d.selected.size;
}

const rows = [];
for (const iters of [1, 2, 3, 5, 10]) {
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  const sel = new SelectionManager();
  sel.ensure(mesh);
  const before = selectCap(sel, mesh, 0);
  const removed = sel.smooth(mesh, iters);
  const after = sel.countFor(mesh);
  rows.push({ iters, before, removed, after, ok: before - removed === after });
  console.log(
    `Junta=${String(iters).padStart(2)}  casquete=${String(before).padStart(4)}  ` +
      `eliminadas=${String(removed).padStart(4)}  ` +
      `restantes=${String(after).padStart(4)}  cuadra=${before - removed === after ? "sí" : "NO"}`,
  );
}

console.log();
const first = rows[0];
const last = rows[rows.length - 1];
const monotonic = rows.every(
  (r, i) => i === 0 || r.removed >= rows[i - 1].removed,
);
const countsOk = rows.every((r) => r.ok);

console.log(
  "Junta=1 pela algo (el borde existe):",
  first.removed > 0 ? "sí" : "NO",
);
console.log(
  "Junta=10 pela más que Junta=1:",
  last.removed > first.removed ? "sí" : "NO",
);
console.log("monotónico (más Junta quita >=):", monotonic ? "sí" : "NO");
console.log("cont cuadra en todas las pasadas:", countsOk ? "sí" : "NO");
console.log(
  `efecto del slider: ${first.removed} -> ${last.removed} caras (x${(last.removed / first.removed).toFixed(1)})`,
);

const ok =
  first.removed > 0 && last.removed > first.removed && monotonic && countsOk;
console.log();
console.log(ok ? "RESULTADO: OK" : "RESULTADO: FALLO");
process.exit(ok ? 0 : 1);

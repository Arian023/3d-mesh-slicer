// Coste real de las operaciones CSG sobre un STL de verdad. Es lo que decide si
// el Worker (Fase 12) es necesario o un lujo: si un corte bloquea el hilo
// principal medio segundo, la UI se congela y no hay preview posible.
//
//   node --experimental-strip-types scripts/bench-csg.mjs <ruta.stl>
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import Manifold from "manifold-3d";
import { patchBVH, SelectionManager } from "../src/lib/three/selection.ts";
import {
  bakedWorldGeometry,
  extractBySelection,
  geometryToManifold,
  splitThroughSelection,
} from "../src/lib/three/manifold-core.ts";

const path = process.argv[2];
if (!path) {
  console.error(
    "uso: node --experimental-strip-types scripts/bench-csg.mjs <ruta.stl>",
  );
  process.exit(1);
}
const mod = await Manifold();
mod.setup();
patchBVH();

const bytes = readFileSync(path);
const raw = new STLLoader().parse(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
);
const nonIdx = raw.index ? raw.toNonIndexed() : raw;
nonIdx.deleteAttribute("normal");
nonIdx.deleteAttribute("uv");
const geo = mergeVertices(nonIdx, 1e-4);
geo.computeVertexNormals();

const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
mesh.updateMatrixWorld(true);
const sel = new SelectionManager();
sel.ensure(mesh);
const data = sel.data(mesh);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e6);
geo.computeBoundingBox();
const c = geo.boundingBox.getCenter(new THREE.Vector3());
const radius = geo.boundingBox.getSize(new THREE.Vector3()).length() / 2;
camera.position
  .copy(c)
  .add(new THREE.Vector3(radius * 1.6, radius * 0.6, radius * 1.6));
camera.lookAt(c);
camera.updateMatrixWorld(true);
camera.updateProjectionMatrix();

console.log(`\n=== ${basename(path)} ===`);
console.log(`  ${data.faceCount.toLocaleString("es")} caras\n`);

const time = (label, fn) => {
  const t = performance.now();
  let out;
  try {
    out = fn();
  } catch (e) {
    console.log(`  ${label.padEnd(34)} FALLO: ${e.message.slice(0, 60)}`);
    return null;
  }
  const ms = performance.now() - t;
  console.log(`  ${label.padEnd(34)} ${ms.toFixed(0).padStart(6)} ms`);
  return { ms, out };
};

// --- Descomposición de la malla (parte de casi todo) ---
const base = time("convertir a Manifold", () =>
  geometryToManifold(mod, bakedWorldGeometry(mesh.geometry, mesh.matrixWorld)),
);

// --- Cortar por plano: el más barato de todos ---
if (base) {
  const n = new THREE.Vector3(0, 1, 0);
  const off = c.dot(n);
  time("splitByPlane (corte por plano)", () =>
    base.out.splitByPlane([n.x, n.y, n.z], off),
  );
}

// --- Extraer tapón: booleano de resta ---
// OJO: `region()` devuelve un NÚMERO (cuántas caras cambiaron), no el Set. El
// Set vive en `selection.data(mesh).selected`.
sel.region(mesh, camera, new THREE.Vector2(0, 0), 30, false);
const caras = new Set(sel.data(mesh).selected);
console.log(`\n  región pintada: ${caras.size.toLocaleString("es")} caras\n`);
const plug = time("extractBySelection (tapón 3mm)", () =>
  base
    ? extractBySelection(mod, base.out, geo, caras, mesh.matrixWorld, 3, 0.2)
    : null,
);
if (plug) {
  console.log(
    `     -> extraído ${plug.out.extracted.volume().toFixed(0)} mm³, ` +
      `resto ${plug.out.remainder.volume().toFixed(0)} mm³`,
  );
}

// --- Corte completo: dos trimByPlane ---
time("splitThroughSelection (partir en 2)", () =>
  base
    ? splitThroughSelection(mod, base.out, geo, caras, mesh.matrixWorld, 0.2)
    : null,
);

console.log();
console.log(
  "  16,7 ms = un fotograma a 60 fps. Todo lo que pase de ahí se nota",
);
console.log("  como la UI congelada mientras dura la operación.");

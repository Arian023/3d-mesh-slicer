// Analiza un STL REAL de fuera del repo (no lo incluye: es un fichero del
// usuario) por el mismo pipeline que usa la app. Sirve para ver how aguanta un
// escaneo de verdad: soldadura, BVH, Manifold y las operaciones CSG.
//
//   node --experimental-strip-types scripts/inspect-stl.mjs <ruta.stl>
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import Manifold from "manifold-3d";
import { patchBVH, SelectionManager } from "../src/lib/three/selection.ts";
import { geometryToManifold } from "../src/lib/three/manifold-core.ts";

const path = process.argv[2];
if (!path) {
  console.error(
    "uso: node --experimental-strip-types scripts/inspect-stl.mjs <ruta.stl>",
  );
  process.exit(1);
}
const mod = await Manifold();
mod.setup();
patchBVH();

const t0 = performance.now();
const bytes = readFileSync(path);
const raw = new STLLoader().parse(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
);
const tLoad = performance.now() - t0;

const pos = raw.attributes.position;
const triCount = pos.count / 3;
console.log(`\n=== ${basename(path)} ===`);
console.log(
  `  ${(bytes.length / 1e6).toFixed(1)} MB, ${triCount.toLocaleString("es")} triángulos`,
);
console.log(`  cargado en ${tLoad.toFixed(0)} ms`);

// --- ¿el STL viene indexado o es sopa? ---
console.log(`  indexado: ${!!raw.index}`);

// --- Caja envolvente antes de soldar ---
raw.computeBoundingBox();
const b0 = raw.boundingBox;
const s0 = b0.getSize(new THREE.Vector3());
console.log(
  `  medida: ${s0.x.toFixed(1)} × ${s0.y.toFixed(1)} × ${s0.z.toFixed(1)} mm`,
);

// --- Soldadura (lo que hace engine.ts al cargar) ---
const t1 = performance.now();
const nonIdx = raw.index ? raw.toNonIndexed() : raw;
nonIdx.deleteAttribute("normal");
nonIdx.deleteAttribute("uv");
const geo = mergeVertices(nonIdx, 1e-4);
geo.computeVertexNormals();
const tWeld = performance.now() - t1;
const weldedVerts = geo.attributes.position.count;
console.log(
  `  soldado: ${triCount.toLocaleString("es")} -> ${(geo.index.count / 3).toLocaleString("es")} tris, ` +
    `${weldedVerts.toLocaleString("es")} verts (${tWeld.toFixed(0)} ms)`,
);

// --- Manifold: ¿es un sólido válido? ---
const t2 = performance.now();
let m = null;
let error = null;
try {
  m = geometryToManifold(mod, geo);
} catch (e) {
  error = e.message;
}
const tMan = performance.now() - t2;

if (!m) {
  console.log(`  FALLO de Manifold: ${error} (${tMan.toFixed(0)} ms)`);
  console.log(
    "  -> Con este archivo NO se pueden hacer cortes. Habría que repararlo.",
  );
  process.exit(0);
}
console.log(
  `  Manifold: ${m.status()}, volumen ${m.volume().toFixed(0)} mm³, ` +
    `genus ${m.genus()}, ${m.numTri().toLocaleString("es")} tris (${tMan.toFixed(0)} ms)`,
);

const t3 = performance.now();
const partes = m.decompose();
console.log(
  `  descomposición: ${partes.length} sólido(s) ` +
    `(${(performance.now() - t3).toFixed(0)} ms)`,
);
const vols = partes
  .map((p) => p.volume())
  .sort((a, b) => b - a)
  .slice(0, 6);
console.log(
  `  volúmenes: ${vols.map((v) => v.toFixed(0)).join(" / ")} mm³` +
    (partes.length > 6 ? ` … (+${partes.length - 6})` : ""),
);

// --- BVH / selección ---
const t4 = performance.now();
const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
const sel = new SelectionManager();
sel.ensure(mesh);
const data = sel.data(mesh);
console.log(
  `  BVH + adyacencia: ${((data.adjacency.size / data.faceCount) * 100).toFixed(1)}% ` +
    `de caras con vecino (${(performance.now() - t4).toFixed(0)} ms)`,
);

// --- Coste real de región() a esta escala (importante para el preview) ---
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e6);
const c = new THREE.Vector3();
geo.boundingBox.getCenter(c);
const radius = geo.boundingBox.getSize(new THREE.Vector3()).length() / 2;
camera.position
  .copy(c)
  .add(new THREE.Vector3(radius * 1.6, radius * 0.6, radius * 1.6));
camera.lookAt(c);
camera.updateMatrixWorld(true);
camera.updateProjectionMatrix();

const ndc = new THREE.Vector2(0, 0);

// 1) Pintar de verdad (clic): recorre la región entera.
const times = [];
let pintado = 0;
for (let i = 0; i < 5; i++) {
  sel.clear(mesh);
  const t = performance.now();
  pintado = sel.region(mesh, camera, ndc, 30, false);
  times.push(performance.now() - t);
}
times.sort((x, y) => x - y);
console.log(
  `  region() al pintar (clic): mediana ${times[2].toFixed(1)} ms, máx ${times[4].toFixed(1)} ms ` +
    `(pintó ${pintado.toLocaleString("es")} caras)`,
);

// 2) Preview de hover: por encima de HOVER_MAX_FACES cae a la cara suelta.
const prev = [];
let prevCaras = 0;
for (let i = 0; i < 10; i++) {
  const t = performance.now();
  const f = sel.previewRegion(mesh, camera, ndc, 30);
  prev.push(performance.now() - t);
  if (f) prevCaras = f.size;
}
prev.sort((x, y) => x - y);
const facetado = data.faceCount > 60000;
console.log(
  `  previewRegion() en hover: mediana ${prev[5].toFixed(2)} ms, ` +
    `${prevCaras} cara(s)${facetado ? " [facetado: malla > 60k]" : ""}`,
);
console.log(
  `  -> hover ${prev[5] < 16.7 ? "OK a 60fps" : prev[5] < 33 ? "OK a 30Hz" : "LENTO"}`,
);
console.log(
  `  -> pintado ${times[2] < 33 ? "OK" : "tarda (hitch al hacer clic, aceptable)"}`,
);

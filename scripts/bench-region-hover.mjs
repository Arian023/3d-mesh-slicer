// Fase 8: coste real de `region()` por hover. Si un raycast + flood fill por
// movimiento de ratón va a atascar el hilo principal, hay que saberlo ANTES
// de implementarlo (el plan avisa de mallas de 100k+ caras).
// Headless: three y three-mesh-bvh funcionan sin DOM.
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { SelectionManager } from "../src/lib/three/selection.ts";

/**
 * Esfera indexada de ~target caras. `SphereGeometry` produce ~2*w*h caras, así
 * que w = h = sqrt(target/2). Sin indexar y sin normal/uv, como hace el
 * pipeline real de carga (mergeVertices solo posicional).
 */
function build(target) {
  const w = Math.max(4, Math.round(Math.sqrt(target / 2)));
  const g = new THREE.SphereGeometry(10, w, w);
  const nonIdx = g.toNonIndexed();
  nonIdx.deleteAttribute("normal");
  nonIdx.deleteAttribute("uv");
  const out = mergeVertices(nonIdx, 1e-4);
  out.computeVertexNormals();
  g.dispose();
  nonIdx.dispose();
  return out;
}

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
camera.position.set(0, 0, 40);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld(true);
camera.updateProjectionMatrix();

// A distancia 40 con fov 50, la media-altura visible es ~18.6 unidades: la
// esfera (r=10) ocupa ~0.54 de NDC. 0.35 va seguro dentro.
const RING = 0.35;

function bench(target, runs) {
  const geo = build(target);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);
  const sel = new SelectionManager();
  const t0 = performance.now();
  sel.ensure(mesh);
  const ensureMs = performance.now() - t0;
  const faceCount = geo.index.count / 3;

  const times = [];
  let painted = 0;
  let hits = 0;
  for (let i = 0; i < runs; i++) {
    const a = (i / runs) * Math.PI * 2;
    const ndc = new THREE.Vector2(Math.cos(a) * RING, Math.sin(a) * RING);
    sel.clear(mesh);
    const t = performance.now();
    const n = sel.region(mesh, camera, ndc, 30, false);
    times.push(performance.now() - t);
    painted = n;
    if (n > 0) hits++;
  }
  times.sort((x, y) => x - y);
  const p50 = times[Math.floor(times.length / 2)];
  const p95 = times[Math.floor(times.length * 0.95)];
  const max = times[times.length - 1];
  console.log(
    `objetivo ${String(target).padStart(7)} → real ${String(faceCount).padStart(7)} caras  ` +
      `ensure ${ensureMs.toFixed(0).padStart(4)}ms  ` +
      `p50=${p50.toFixed(2).padStart(7)}  p95=${p95.toFixed(2).padStart(7)}  max=${max.toFixed(2).padStart(7)}  ` +
      `aciertos ${hits}/${runs} (pintó ${painted})`,
  );
  return { target, faceCount, p50, p95, max, hits, runs, ensureMs };
}

console.log("Coste de region() por hover (30° de sensibilidad):\n");
const rows = [
  bench(1_000, 20),
  bench(10_000, 20),
  bench(50_000, 15),
  bench(200_000, 10),
];

console.log();
const budget30 = 33; // 30 Hz
const budget60 = 16.7; // 60 Hz
console.log(
  `presupuesto: ${budget60.toFixed(1)}ms (60fps) / ${budget30}ms (30Hz)\n`,
);
let worst60 = true;
let worst30 = true;
for (const r of rows) {
  const ok60 = r.p95 < budget60;
  const ok30 = r.p95 < budget30;
  if (!ok60) worst60 = false;
  if (!ok30) worst30 = false;
  console.log(
    `  ${String(r.faceCount).padStart(7)} caras: p95 ${r.p95.toFixed(2).padStart(6)}ms  ` +
      `60fps=${ok60 ? "OK" : "NO"}  30Hz=${ok30 ? "OK" : "NO"}`,
  );
}

console.log();
if (rows.some((r) => r.hits === 0)) {
  console.log(
    "ATENCIÓN: algún caso no impactó (hits=0), el resultado no vale.",
  );
  process.exit(1);
}
console.log(
  worst60
    ? "Conclusión: el hover es viable a 60fps en todas las tallas probadas."
    : worst30
      ? "Conclusión: viable a 30Hz pero no a 60fps -> throttle a 30Hz con requestAnimationFrame."
      : "Conclusión: demasiado lento incluso a 30Hz -> hace falta facetado del hover.",
);

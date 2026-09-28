// Comprueba que los STL de `samples/` sirven de verdad: los pasa por el mismo
// pipeline que usa la app al cargarlos (STLLoader → soldadura → Manifold) y
// exige números. Si un archivo no aguanta, no sirve para probar la Fase 10.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { patchBVH } from "../src/lib/three/selection.ts";
import { SelectionManager } from "../src/lib/three/selection.ts";
import Manifold from "manifold-3d";
import {
  extractBySelection,
  geometryToManifold,
} from "../src/lib/three/manifold-core.ts";

const mod = await Manifold();
mod.setup();
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "samples");
const loader = new STLLoader();
patchBVH();

let fallos = 0;
for (const name of ["ojo.stl", "flexi.stl", "corte.stl"]) {
  console.log(`\n=== ${name} ===`);
  // STLLoader espera un ArrayBuffer; el Buffer de Node hay que copiarlo.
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
  console.log(
    `  soldado: ${nonIdx.index ? nonIdx.index.count / 3 : nonIdx.attributes.position.count / 3} ` +
      `tris -> ${geo.index.count / 3} tris, ${geo.attributes.position.count} verts`,
  );

  // Manifold: ¿es estanco?
  let m;
  try {
    m = geometryToManifold(mod, geo);
  } catch (e) {
    console.log(`  FALLO: Manifold lo rechaza: ${e.message}`);
    fallos++;
    continue;
  }
  const partes = m.decompose();
  console.log(
    `  Manifold: ${m.status()}, volumen ${m.volume().toFixed(1)} mm³, ` +
      `${partes.length} sólido(s) descomuesto(s)`,
  );

  // ¿Se puede pintar una región y cortar?
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  const sel = new SelectionManager();
  sel.ensure(mesh);
  const data = sel.data(mesh);
  console.log(
    `  BVH listo, adyacencia en ${data.adjacency.size} caras (${((data.adjacency.size / (geo.index.count / 3)) * 100).toFixed(0)}% con vecino)`,
  );

  // Mayor componente conexa de la adyacencia = lo que «Región» seleccionaría.
  const seen = new Set();
  let mejor = 0;
  for (let f = 0; f < data.faceCount; f++) {
    if (seen.has(f)) continue;
    const stack = [f];
    seen.add(f);
    let n = 0;
    while (stack.length) {
      const g = stack.pop();
      n++;
      for (const h of data.adjacency.get(g) ?? []) {
        if (!seen.has(h)) {
          seen.add(h);
          stack.push(h);
        }
      }
    }
    if (n > mejor) mejor = n;
  }
  console.log(`  mayor región conexa: ${mejor} caras`);

  if (mejor > 0) {
    // Corta la mayor región con profundidad proporcional al modelo.
    const box = new THREE.Box3().setFromBufferAttribute(
      geo.attributes.position,
    );
    const size = box.getSize(new THREE.Vector3()).length();
    const depth = Math.max(0.5, Math.round(size * 0.04 * 10) / 10);
    const caras = new Set();
    // Región tipo "casquete": las caras cuyo centroide queda por encima de un
    // umbral. Es lo que selecciona la herramienta Región al hacer clic con
    // sensibilidad baja (~30°). Seleccionar la esfera ENTERA no serviría: la
    // normal media se anula y no hay dirección de corte.
    {
      const pos = geo.attributes.position;
      const idx = geo.index;
      const ys = [];
      for (let f = 0; f < data.faceCount; f++) {
        ys.push(
          (pos.getY(idx.getX(f * 3)) +
            pos.getY(idx.getX(f * 3 + 1)) +
            pos.getY(idx.getX(f * 3 + 2))) /
            3,
        );
      }
      ys.sort((a, b) => b - a);
      const corte = ys[Math.floor(ys.length * 0.15)]; // 15% más alto
      for (let f = 0; f < data.faceCount; f++) {
        if (
          (pos.getY(idx.getX(f * 3)) +
            pos.getY(idx.getX(f * 3 + 1)) +
            pos.getY(idx.getX(f * 3 + 2))) /
            3 >
          corte
        ) {
          caras.add(f);
        }
      }
    }
    if (caras.size === 0) {
      console.log("  sin casquete que cortar");
      continue;
    }
    console.log(`  región de corte: ${caras.size} caras (casquete superior)`);
    const I = new THREE.Matrix4();
    const vol0 = m.volume();
    try {
      // Sin holgura: el material debe conservarse exactamente.
      const r0 = extractBySelection(mod, m, geo, caras, I, depth, 0);
      const suma0 = r0.extracted.volume() + r0.remainder.volume();
      const deriva0 = (Math.abs(suma0 - vol0) / vol0) * 100;
      const ok0 = deriva0 < 0.001;
      console.log(
        `  «Aplicar corte» sin holgura (prof ${depth} mm, ${caras.size} caras): ` +
          `${r0.extracted.volume().toFixed(1)} + ${r0.remainder
            .volume()
            .toFixed(1)} = ${suma0.toFixed(1)} mm³ (original ${vol0.toFixed(
            1,
          )}, deriva ${deriva0.toFixed(5)}%) ${ok0 ? "OK" : "FALLO"}`,
      );
      if (!ok0) fallos++;

      // Con holgura: la pieza extraída NO crece, el hueco sí se ensancha.
      const r = extractBySelection(mod, m, geo, caras, I, depth, 0.2);
      const ok1 = r.extracted.volume() === r0.extracted.volume();
      const ok2 = r.remainder.volume() < r0.remainder.volume();
      console.log(
        `  con holgura 0.2 mm: extraído ${r.extracted
          .volume()
          .toFixed(1)} (sin holgura ${r0.extracted
          .volume()
          .toFixed(1)}) ${ok1 ? "igual OK" : "CRECIÓ FALLO"} · ` +
          `resto ${r.remainder.volume().toFixed(1)} (sin holgura ${r0.remainder
            .volume()
            .toFixed(1)}) ${ok2 ? "hueco mayor OK" : "sin cambio FALLO"}`,
      );
      console.log(
        `    estado: extraído ${r.extracted.status()}, resto ${r.remainder.status()}`,
      );
      if (!ok1 || !ok2) fallos++;
    } catch (e) {
      console.log(`  FALLO al cortar: ${e.message}`);
      fallos++;
    }
  }
}

console.log();
console.log(fallos === 0 ? "RESULTADO: OK" : `RESULTADO: FALLO (${fallos})`);
process.exit(fallos === 0 ? 0 : 1);

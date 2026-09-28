// Comprobación de los STL de `samples/` por el pipeline real de la app:
// carga → soldadura → BVH → Manifold. Además comprueba que `figura.stl` es un
// único sólido conexo y da sus medidas, que es lo que hace falta para saber si
// merece la pena partirla en dos.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import Manifold from "manifold-3d";
import { patchBVH, SelectionManager } from "../src/lib/three/selection.ts";
import { geometryToManifold } from "../src/lib/three/manifold-core.ts";

const mod = await Manifold();
mod.setup();
patchBVH();
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "samples");
const loader = new STLLoader();

function load(name) {
  const bytes = readFileSync(join(dir, name));
  const raw = loader.parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const nonIdx = raw.index ? raw.toNonIndexed() : raw;
  nonIdx.deleteAttribute("normal");
  nonIdx.deleteAttribute("uv");
  const geo = mergeVertices(nonIdx, 1e-4);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

let fallos = 0;
const check = (label, cond, extra) => {
  console.log(
    `  ${cond ? "OK   " : "FALLO"} ${label}${extra ? ` — ${extra}` : ""}`,
  );
  if (!cond) fallos++;
};

for (const name of ["figura.stl", "flexi.stl", "corte.stl"]) {
  console.log(`\n=== ${name} ===`);
  const geo = load(name);
  const box = geo.boundingBox;
  const size = box.getSize(new THREE.Vector3());
  console.log(
    `  ${geo.index.count / 3} tris, ${geo.attributes.position.count} verts, ` +
      `medidas ${size.x.toFixed(0)} × ${size.y.toFixed(0)} × ${size.z.toFixed(0)} mm`,
  );

  const m = geometryToManifold(mod, geo);
  const partes = m.decompose();
  console.log(
    `  Manifold ${m.status()}, volumen ${m.volume().toFixed(1)} mm³, ` +
      `${partes.length} sólido(s), genus ${m.genus()}`,
  );
  check("Manifold lo acepta", m.status() === "NoError");

  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  const sel = new SelectionManager();
  sel.ensure(mesh);
  const data = sel.data(mesh);
  const conVecino = (data.adjacency.size / data.faceCount) * 100;
  console.log(
    `  adyacencia: ${conVecino.toFixed(0)}% de las caras tienen vecino`,
  );
  check("la mayoría de caras tienen vecino (Región funciona)", conVecino > 90);

  if (name === "figura.stl") {
    check(
      "figura es UN sólido conexo",
      partes.length === 1,
      `${partes.length}`,
    );
    check(
      "figura es alta (merece la pena partirla)",
      size.y > 150,
      `${size.y.toFixed(0)} mm de alto`,
    );
    // La altura explica el caso de uso: si mide más que la cama (250 mm
    // típico), partirla en dos es lo razonable.
    console.log(
      `    alto ${size.y.toFixed(0)} mm · ancho ${size.x.toFixed(0)} mm · ` +
        `fondo ${size.z.toFixed(0)} mm`,
    );
  }
  if (name === "flexi.stl") {
    check(
      "flexi son 4 sólidos sueltos",
      partes.length === 4,
      `${partes.length}`,
    );
  }
}

console.log();
console.log(fallos === 0 ? "RESULTADO: OK" : `RESULTADO: FALLO (${fallos})`);
process.exit(fallos === 0 ? 0 : 1);

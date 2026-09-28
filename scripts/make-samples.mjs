// Genera los STL de prueba en `samples/` con las primitivas de Manifold, así
// que son **estancos por construcción** (los STL hechos a mano o descargados
// suelen traer caras abiertas y los booleanos los rechazan).
//
//   node scripts/make-samples.mjs
//
// Modelos:
//   ojo.stl   — cuerpo esférico con un ojo cilíndrico que sobresale. Es el caso
//               del tutorial: pintar la tapa del ojo y «Aplicar corte» debe
//               desprender un tapón que se pueda mover.
//   flexi.stl — tres piezas separadas (cabeza / cuerpo / pata) en un único
//               archivo, para probar «Separar piezas».
//   corte.stl — esfera con un resalte en un lado, para «Cortar por plano».
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import Manifold from "manifold-3d";

const mod = await Manifold();
mod.setup();
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "samples");
mkdirSync(outDir, { recursive: true });

/** Manifold -> BufferGeometry indexada y soldada (como la carga real). */
function toGeometry(m) {
  const mesh = m.getMesh();
  const n = mesh.vertProperties.length / mesh.numProp;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = mesh.vertProperties[i * mesh.numProp];
    pos[i * 3 + 1] = mesh.vertProperties[i * mesh.numProp + 1];
    pos[i * 3 + 2] = mesh.vertProperties[i * mesh.numProp + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.triVerts), 1));
  const welded = mergeVertices(geo.toNonIndexed(), 1e-4);
  welded.computeVertexNormals();
  geo.dispose();
  return welded;
}

const exporter = new STLExporter();

function save(name, m, note) {
  const geo = toGeometry(m);
  // Centrado en el origen, como hacen los loaders de la app.
  geo.center();
  const binary = exporter.parse(new THREE.Mesh(geo), { binary: true });
  // `STLExporter.parse` devuelve un DataView, no un ArrayBuffer: hay que
  // copiarlo por buffer/offset/longitud o `Buffer.from` lo deja vacío.
  const data = Buffer.from(binary.buffer, binary.byteOffset, binary.byteLength);
  const path = join(outDir, name);
  writeFileSync(path, data);
  console.log(
    `${name.padEnd(12)} ${String(geo.index.count / 3).padStart(6)} tris  ` +
      `${String(geo.attributes.position.count).padStart(6)} verts  ` +
      `${String(data.length).padStart(7)} bytes  ` +
      `vol ${m.volume().toFixed(1).padStart(10)} mm³  genus ${m.genus()}  — ${note}`,
  );
  geo.dispose();
}

// --- ojo.stl: cuerpo + ojo cilíndrico que sobresale ------------------------
// El ojo va en +Z: la tapa mira a la cámara, así que con Región a ±30° (el
// defecto) se selecciona solo la tapa, no el cilindro entero.
{
  const cuerpo = mod.Manifold.sphere(30, 32);
  const ojo = mod.Manifold.cylinder(20, 9, 9, 32, false).translate([0, 0, 25]);
  const ojoIzq = mod.Manifold.cylinder(20, 9, 9, 32, false).translate([
    -14, 8, 22,
  ]);
  const ojoDer = mod.Manifold.cylinder(20, 9, 9, 32, false).translate([
    14, 8, 22,
  ]);
  const m = cuerpo.add(ojo).add(ojoIzq).add(ojoDer);
  if (m.status() !== "NoError") throw new Error(`ojo: ${m.status()}`);
  save("ojo.stl", m, "esfera con 3 ojos salidos (caso del tutorial)");
}

// --- flexi.stl: tres sólidos en un único archivo ----------------------------
{
  // `cube(size, center)`: sin `center` la caja va de 0 a size en cada eje, y
  // acababa solapando la cabeza. Con `center: true` se centra en el origen.
  // Se dejan huecos deliberados: dos sólidos que se tocan se fusionan en uno
  // y `decompose()` no tendría nada que separar.
  const cabeza = mod.Manifold.sphere(14, 24).translate([0, 30, 0]); // 16..44
  const cuerpo = mod.Manifold.cube([24, 28, 20], true); // -14..14
  const pataIzq = mod.Manifold.cube([8, 18, 10], true).translate([-10, -24, 0]); // -33..-15
  const pataDer = mod.Manifold.cube([8, 18, 10], true).translate([10, -24, 0]);
  // `compose` es topológico: une sin resolver, así que los sólidos siguen
  // siendo topológicamente independientes. Es justo lo que la app encuentra
  // al cargar un flexi de verdad.
  const m = mod.Manifold.compose([cabeza, cuerpo, pataIzq, pataDer]);
  const partes = m.decompose();
  if (partes.length !== 4) {
    throw new Error(`flexi: esperaba 4 sólidos, obtuve ${partes.length}`);
  }
  save(
    "flexi.stl",
    m,
    `cabeza + cuerpo + 2 patas, ${partes.length} sólidos sueltos`,
  );
}

// --- corte.stl: para «Cortar por plano» ------------------------------------
{
  const esfera = mod.Manifold.sphere(28, 32);
  const base = mod.Manifold.cylinder(6, 12, 18, 32, false).translate([
    0, -26, 0,
  ]);
  const m = esfera.add(base);
  if (m.status() !== "NoError") throw new Error(`corte: ${m.status()}`);
  save("corte.stl", m, "esfera sobre una base troncoconica");
}

console.log(`\nEscritos en ${outDir}`);
console.log(
  "Abre el visor (pnpm dev) y arrastra cualquiera de estos archivos.",
);

// Genera los STL de prueba en `samples/` con las primitivas de Manifold, así
// que son **estancos por construcción** (los STL hechos a mano o descargados
// suelen traer caras abiertas y los booleanos los rechazan).
//
//   node scripts/make-samples.mjs
//
// Modelos:
//   casa.stl     — maqueta arquitectónica con tejado y chimenea.
//   faro.stl     — torre con balcón y linterna.
//   pinguino.stl — figura con detalles para cortar o extraer.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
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
  validateSTL(name, binary);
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

// Comprueba los bytes exportados, no solo el sólido previo al STL.
function validateSTL(name, binary) {
  const geo = new STLLoader().parse(
    binary.buffer.slice(
      binary.byteOffset,
      binary.byteOffset + binary.byteLength,
    ),
  );
  const positions = geo.getAttribute("position").array;
  const mesh = new mod.Mesh({
    numProp: 3,
    vertProperties: positions,
    triVerts: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i),
  });
  mesh.merge();
  const solid = mod.Manifold.ofMesh(mesh);
  if (solid.status() !== "NoError" || solid.decompose().length !== 1) {
    throw new Error(`${name}: STL no estanco o con partes desconectadas`);
  }
  const volume = solid.volume();
  if (!(volume > 0)) throw new Error(`${name}: volumen inválido`);
  const bounds = solid.boundingBox();
  for (let axis = 0; axis < 3; axis++) {
    const normal = [0, 0, 0];
    normal[axis] = 1;
    const offset = (bounds.min[axis] + bounds.max[axis]) / 2;
    const halves = solid.splitByPlane(normal, offset);
    const drift = Math.abs(halves[0].volume() + halves[1].volume() - volume);
    if (
      halves.some(
        (half) => half.status() !== "NoError" || half.volume() <= 0,
      ) ||
      drift / volume > 1e-6
    ) {
      throw new Error(`${name}: fallo de corte en eje ${axis}`);
    }
    console.log(
      `  corte ${"XYZ"[axis]}: ${halves.map((half) => half.volume().toFixed(2)).join(" + ")} mm³; deriva ${((100 * drift) / volume).toFixed(6)}%`,
    );
    halves.forEach((half) => half.delete());
  }
  console.log(
    `  STL validado: 1 sólido; tamaño ${bounds.max.map((v, i) => (v - bounds.min[i]).toFixed(1)).join(" × ")} mm (X/Y/Z)`,
  );
  solid.delete();
  geo.dispose();
}

{
  const M = mod.Manifold;
  const box = (size, position) => M.cube(size, true).translate(position);
  const ellipsoid = (radii, position) =>
    M.sphere(1, 48).scale(radii).translate(position);
  const cylinderY = (height, bottom, top, position) =>
    M.cylinder(height, bottom, top, 64, true)
      .rotate(-90, 0, 0)
      .translate(position);

  // Casa: tejado a dos aguas macizo, huecos ciegos y marcos en relieve.
  // Los huecos NO atraviesan la casa: permite cortar una maqueta sólida.
  const roof = M.hull([
    [-47, 59, -37],
    [47, 59, -37],
    [-47, 59, 37],
    [47, 59, 37],
    [0, 91, -37],
    [0, 91, 37],
  ]);
  let house = M.union([
    box([96, 6, 80], [0, 3, 0]),
    box([80, 56, 60], [0, 33, 0]),
    roof,
    box([12, 35, 12], [23, 86, -12]),
    box([16, 4, 16], [23, 103, -12]),
    box([22, 35, 4], [0, 23, 31]),
    box([24, 23, 4], [-25, 40, 31]),
    box([24, 23, 4], [25, 40, 31]),
    box([28, 3, 12], [0, 7, 35]),
  ]).subtract(box([16, 29, 8], [0, 21, 33]));
  for (const x of [-25, 25]) {
    house = house
      .subtract(box([18, 17, 8], [x, 40, 33]))
      .add(box([2, 17, 5], [x, 40, 30]))
      .add(box([18, 2, 5], [x, 40, 30]));
  }
  house = house.subtract(box([7, 5, 7], [23, 105, -12]));
  save("casa.stl", house, "maqueta con tejado, chimenea, puerta y ventanas");

  // Faro: torre cónica, puerta, ventanas, balcón y linterna facetada.
  let lighthouse = M.union([
    cylinderY(8, 34, 34, [0, 4, 0]),
    cylinderY(6, 29, 27, [0, 10, 0]),
    cylinderY(102, 23, 15, [0, 62, 0]),
    cylinderY(5, 26, 26, [0, 113, 0]),
    M.cylinder(25, 14, 14, 12, true).rotate(-90, 0, 0).translate([0, 127, 0]),
    cylinderY(4, 21, 21, [0, 140, 0]),
    cylinderY(18, 22, 0, [0, 150, 0]),
    ellipsoid([3, 4, 3], [0, 159, 0]),
    box([14, 4, 15], [0, 6, 27]),
    box([12, 4, 10], [0, 10, 24]),
  ]).subtract(box([10, 21, 12], [0, 23, 23]));
  for (const y of [52, 77, 101]) {
    const radius = 23 - ((y - 11) / 102) * 8;
    lighthouse = lighthouse.subtract(box([7, 11, 8], [0, y, radius]));
  }
  // Bajorrelieves en las caras de la linterna, sin paredes finas ni piezas sueltas.
  for (let angle = 15; angle < 360; angle += 30) {
    const recess = box([4, 16, 5], [0, 127, 14]).rotate(0, angle, 0);
    lighthouse = lighthouse.subtract(recess);
  }
  save("faro.stl", lighthouse, "torre con balcón, ventanas y cubierta cónica");

  // Pingüino de sobremesa: aletas, patas, barriga y cara en relieve.
  let penguin = M.union([
    cylinderY(5, 34, 34, [0, 2.5, 0]),
    ellipsoid([12, 6, 18], [-13, 9, 8]),
    ellipsoid([12, 6, 18], [13, 9, 8]),
    ellipsoid([28, 41, 23], [0, 49, 0]),
    ellipsoid([23, 24, 21], [0, 92, 0]),
    ellipsoid([21, 30, 8], [0, 46, 19]),
    ellipsoid([7, 27, 12], [0, 0, 0]).rotate(0, 0, 22).translate([-26, 51, 0]),
    ellipsoid([7, 27, 12], [0, 0, 0]).rotate(0, 0, -22).translate([26, 51, 0]),
    ellipsoid([9, 11, 5], [-9, 98, 18]),
    ellipsoid([9, 11, 5], [9, 98, 18]),
    ellipsoid([3, 4, 3], [-9, 100, 22]),
    ellipsoid([3, 4, 3], [9, 100, 22]),
    M.hull([
      [-8, 88, 17],
      [8, 88, 17],
      [-7, 96, 18],
      [7, 96, 18],
      [0, 91, 35],
    ]),
  ]);
  // Dos surcos pequeños sugieren los dedos sin debilitar la base.
  for (const x of [-17, -9, 9, 17]) {
    penguin = penguin.subtract(box([1.4, 3, 8], [x, 14, 21]));
  }
  save(
    "pinguino.stl",
    penguin,
    "figura con pico, ojos, aletas y patas sobre base",
  );
}

console.log(`\nEscritos en ${outDir}`);
console.log("Abre el visor y arrastra cualquiera de estos archivos.");

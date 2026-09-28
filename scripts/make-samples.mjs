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

// --- figura.stl: la principal ----------------------------------------------
// Figura alta (187 mm) con cabeza, ojos salidos, brazos y piernas. Está pensada
// para las dos operaciones clave:
//   · «Aplicar corte» pintando una franja a media altura -> dos mitades
//   · «Extraer pieza» pintando la tapa de un ojo -> un tapón suelto
{
  const M = mod.Manifold;
  // OJO: el cilindro de Manifold va a lo largo del eje **Z**, no del Y. Para
  // tener un cilindro vertical hay que girarlo 90° sobre X. Sin esto, los
  // brazos y las piernas salen tumbados en horizontal y la figura se rompe en
  // varios sólidos sueltos.
  const cilY = (h, r, seg = 20) =>
    M.cylinder(h, r, r, seg, true).rotate(90, 0, 0);
  // Cápsula vertical: cilindro + dos esferas en los extremos.
  const capsulaY = (h, r) => {
    const mitad = Math.max(0, h / 2 - r);
    return cilY(h, r)
      .add(M.sphere(r, 20).translate([0, mitad, 0]))
      .add(M.sphere(r, 20).translate([0, -mitad, 0]));
  };

  const partes = [
    // Piernas: de y=-75 a y=-29, para SOLAPAR el torso (que acaba en y=-31).
    // Con el centro en y=-58 llegaban solo a y=-35 y quedaban sueltas.
    capsulaY(46, 11).translate([-14, -52, 0]),
    capsulaY(46, 11).translate([14, -52, 0]),
    // Torso: y -31..31.
    M.cube([54, 62, 34], true),
    // Brazos: sobresalen por +/-X desde el torso.
    capsulaY(42, 9).rotate(0, 0, 18).translate([-33, 2, 0]),
    capsulaY(42, 9).rotate(0, 0, -18).translate([33, 2, 0]),
    // Cuello: tiene que SOLAPAR torso y cabeza. Dos volúmenes que solo se
    // tocan en un punto siguen siendo sólidos separados.
    cilY(26, 14, 24).translate([0, 34, 0]), // y 21..47
    M.sphere(31, 32).translate([0, 70, 0]), // y 39..101
    // Ojos: cilindros que sobresalen en +Z, como en el tutorial.
    M.cylinder(16, 10, 9, 24, false).translate([-12, 76, 22]),
    M.cylinder(16, 10, 9, 24, false).translate([12, 76, 22]),
  ];
  const m = partes.reduce((acc, p) => acc.add(p));
  if (m.status() !== "NoError") throw new Error(`figura: ${m.status()}`);
  const solidos = m.decompose().length;
  if (solidos !== 1) {
    throw new Error(
      `figura: debería ser 1 sólido y sale ${solidos}. Alguna parte no llega a ` +
        `tocarse con la anterior.`,
    );
  }
  save("figura.stl", m, "figura alta con ojos: corte y extracción");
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
  save("corte.stl", m, "esfera sobre una base troncocónica");
}

console.log(`\nEscritos en ${outDir}`);
console.log(
  "Abre el visor (pnpm dev) y arrastra cualquiera de estos archivos.",
);

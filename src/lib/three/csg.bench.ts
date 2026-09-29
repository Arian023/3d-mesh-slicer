// Coste real de las operaciones CSG. Es lo que justifica que el CSG viva en
// un Worker y no sea un lujo: si un corte bloquea el hilo principal, la UI se
// congela y no hay preview ni cancelación posible.
//
//   pnpm bench
//   MESH_BENCH_FACES=30000 pnpm bench   (para acortar la malla de prueba)
//
// Cifras de referencia, medidas sobre un escaneo real de 300 000 caras (15 MB)
// en el hilo principal, están en `.ai/RULES.md`:
//   convertir a Manifold 1256 ms · corte por plano  412 ms
//   extraer tapón      3902 ms · partir en dos     1271 ms
//
// `bench` MIDE, no aprueba: los umbrales dependen de la máquina y del build,
// así que no se comprueban con `expect` (serían falsos rojos). Lo que sí se fija
// en tests normales son las DECISIONES que salieron de estas mediciones, por
// ejemplo `HOVER_MAX_FACES` en `selection.test.ts`.

import { expect, test } from "vitest";
import * as THREE from "three";
import Manifold from "manifold-3d";
import { weldGeometry } from "./weld.js";
import { SelectionManager, type StdMesh } from "./selection.js";
import {
  bakedWorldGeometry,
  extractBySelection,
  geometryToManifold,
  splitThroughSelection,
  type ManifoldModule,
} from "./manifold-core.js";

/**
 * Tope de tiempo e iteraciones para la comparación. Sin esto, a escala de
 * escaneo una sola entrada tardaría minutos en repetirse: «extraer tapón» son
 * ~3,9 s por operación a 300 000 caras.
 */
const OPS = { time: 500, iterations: 10 };

/** Los nombres de las operaciones medidas, en el orden de la tabla. */
const OPERACIONES = [
  "convertir a Manifold",
  "corte por plano (splitByPlane)",
  "extraer tapón (extractBySelection)",
  "partir en dos (splitThroughSelection)",
  "descomponer (decompose)",
  "región al pintar (region)",
  "preview de hover (previewRegion)",
] as const;

/**
 * Nº de triángulos de la malla de prueba.
 *
 * Por defecto 50 000, no 300 000: a escala de escaneo real «extraer tapón» son
 * ~3,9 s por operación y el bench tardaría minutos. Para reproducir las cifras
 * de referencia de `.ai/RULES.md` (que sí son de 300 000):
 *
 *   MESH_BENCH_FACES=300000 pnpm bench
 */
const CARAS = Number(process.env.MESH_BENCH_FACES ?? 50_000);

/**
 * Casquete polar: las caras cuya normal apunta a +Y dentro de `maxAngle`. Es
 * una región conexa con normal media no nula, que es lo que exige
 * `buildPinSoup` para poder cortar.
 */
function polarCap(geo: THREE.BufferGeometry, maxAngle: number) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const idx = geo.index!;
  const out = new Set<number>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let f = 0; f < idx.count / 3; f++) {
    a.fromBufferAttribute(pos, idx.getX(f * 3));
    b.fromBufferAttribute(pos, idx.getX(f * 3 + 1));
    c.fromBufferAttribute(pos, idx.getX(f * 3 + 2));
    n.copy(b).sub(a).cross(c.sub(a)).normalize();
    if (n.y > Math.cos((maxAngle * Math.PI) / 180)) out.add(f);
  }
  return out;
}

/** Esfera soldada + Manifold + una región «pintada», como la de la app. */
async function setup() {
  const mod: ManifoldModule = await Manifold();
  mod.setup();

  // Esfera indexada y soldada: la forma más barata de tener muchas caras
  // manifold-estancas sin depender de un archivo externo.
  const w = Math.max(4, Math.round(Math.sqrt(CARAS / 2)));
  const raw = new THREE.SphereGeometry(10, w, w);
  const geo = weldGeometry(raw);
  raw.dispose();

  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);
  const sel = new SelectionManager();
  sel.ensure(mesh);

  const base = geometryToManifold(
    mod,
    bakedWorldGeometry(mesh.geometry, mesh.matrixWorld),
  );

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e6);
  const center = geo.boundingBox!.getCenter(new THREE.Vector3());
  const radius = geo.boundingBox!.getSize(new THREE.Vector3()).length() / 2;
  camera.position
    .copy(center)
    .add(new THREE.Vector3(radius * 1.6, radius * 0.6, radius * 1.6));
  camera.lookAt(center);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  // OJO: con `region()` al 30° sobre una esfera la región la cubre ENTERA, y
  // sus normales se cancelan: `buildPinSoup` lanza («la selección no define una
  // dirección de corte») y el bench no mide nada. Se usa un casquete polar,
  // que es lo que pinta de verdad un usuario al hacer clic con Región.
  const faces = polarCap(geo, 25);
  sel.data(mesh)!.selected = new Set(faces);

  return {
    mod,
    geo,
    mesh,
    sel,
    base,
    faces,
    camera,
    total: geo.index!.count / 3,
  };
}

test(`operaciones CSG sobre ${CARAS.toLocaleString("es")} caras`, async ({
  bench,
}) => {
  const { mod, geo, mesh, sel, base, faces, camera, total } = await setup();
  const ndc = new THREE.Vector2(0, 0);
  // Es una ESFERA: todas las caras tienen la misma normal, así que una región
  // con 30° de sensibilidad la cubre entera. Es el peor caso para el flood
  // fill, que es justo lo que se quiere medir.
  console.log(
    `    malla: ${total.toLocaleString("es")} caras, región de ${faces.size}`,
  );

  const resultados = await bench.compare(
    bench("convertir a Manifold", () => {
      geometryToManifold(
        mod,
        bakedWorldGeometry(mesh.geometry, mesh.matrixWorld),
      );
    }),
    bench("corte por plano (splitByPlane)", () => {
      base.splitByPlane([0, 1, 0], 0);
    }),
    bench("extraer tapón (extractBySelection)", () => {
      extractBySelection(mod, base, geo, faces, mesh.matrixWorld, 3, 0.2);
    }),
    bench("partir en dos (splitThroughSelection)", () => {
      splitThroughSelection(base, geo, faces, mesh.matrixWorld, 0.2);
    }),
    bench("descomponer (decompose)", () => {
      base.decompose();
    }),
    bench("región al pintar (region)", () => {
      sel.clear(mesh as StdMesh);
      sel.region(mesh as StdMesh, camera, ndc, 30, false);
    }),
    // El hover NO hace flood fill por encima de HOVER_MAX_FACES: cae a un
    // raycast O(1). Es la diferencia entre 159 ms y 1 ms por movimiento.
    bench("preview de hover (previewRegion)", () => {
      sel.previewRegion(mesh as StdMesh, camera, ndc, 30);
    }),
    OPS,
  );

  // El bench tiene que haber ejecutado las siete operaciones. Si alguna
  // fallara (o se colgara) el resultado estaría incompleto y la tabla que se
  // imprime arriba estaría mintiendo. `OPERACIONES` es la MISMA lista que se
  // pasa a `bench.compare`, para que no se puedan desincronizar.
  expect(OPERACIONES).toHaveLength(7);
  for (const op of OPERACIONES) {
    expect(resultados.get(op), `no se midió: ${op}`).toBeDefined();
  }
});

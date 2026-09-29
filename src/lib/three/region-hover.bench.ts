// Coste de `region()` por movimiento de ratón. De aquí salió el techo
// `HOVER_MAX_FACES` de la Fase 8.
//
//   pnpm bench
//
// El número que importa: el flood fill escala con las caras de la MALLA, no
// con las de la región. Medido con esferas indexadas a 30° de sensibilidad
// (cara visible):
//
//   924 caras  → p95   2.4 ms   (60 fps holgado)
//   9 940      → p95   6.1 ms   (60 fps)
//  49 612      → p95  29.0 ms   (solo 30 fps)
// 199 080      → p95 159.0 ms   inservible
//
// Por encima de 60 000 caras el hover NO recorre la región: resalta solo la
// cara bajo el cursor, que es un raycast O(1) con el BVH. Eso es lo que
// comprueba `HOVER_MAX_FACES` en `selection.test.ts`; aquí solo se mide cuánto
// cuesta de verdad.
//
// `bench` MIDE, no aprueba: los umbrales dependen de la máquina.

import { expect, test } from "vitest";
import * as THREE from "three";
import { weldGeometry } from "./weld.js";
import { SelectionManager, type StdMesh } from "./selection.js";

/**
 * Tope de tiempo e iteraciones: a 200 000 caras una pasada de `region()` son
 * ~160 ms y sin tope el bench tardaría minutos.
 */
const OPS = { time: 300, iterations: 10 };

/** Esfera indexada y soldada de ~`target` caras, como la del pipeline real. */
function build(target: number) {
  const w = Math.max(4, Math.round(Math.sqrt(target / 2)));
  const raw = new THREE.SphereGeometry(10, w, w);
  const out = weldGeometry(raw);
  raw.dispose();
  return out;
}

function cameraAt(distance: number) {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

// A distancia 40 con fov 50 la media-altura visible es ~18.6 unidades: la
// esfera (r=10) ocupa ~0.54 de NDC, así que 0.35 va dentro con holgura.
const RING = 0.35;

test("coste de region() según el tamaño de la malla", async ({ bench }) => {
  const camera = cameraAt(40);
  const CASOS = [1_000, 10_000, 50_000, 200_000] as const;
  const esperadas: string[] = [];
  const tareas: ReturnType<typeof bench>[] = [];

  for (const target of CASOS) {
    const geo = build(target);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    mesh.updateMatrixWorld(true);
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const faces = geo.index!.count / 3;
    // Se recorren varios puntos del anillo para no medir un caso afortunado.
    const puntos = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return new THREE.Vector2(Math.cos(a) * RING, Math.sin(a) * RING);
    });

    const pintar = (i: number) => {
      sel.clear(mesh as StdMesh);
      sel.region(mesh as StdMesh, camera, puntos[i % puntos.length], 30, false);
    };
    const prefijo = `${String(faces).padStart(7)} caras`;
    esperadas.push(
      `${prefijo}: region() al pintar`,
      `${prefijo}: previewRegion() en hover`,
    );
    tareas.push(
      bench(`${prefijo}: region() al pintar`, () => pintar(0)),
      // Por encima de HOVER_MAX_FACES el preview cae a la cara suelta: un
      // raycast O(1), no un flood fill. La diferencia entre las dos filas de la
      // tabla es la razón de ser del techo.
      bench(`${prefijo}: previewRegion() en hover`, () => {
        sel.previewRegion(mesh as StdMesh, camera, puntos[0], 30);
      }),
    );
  }

  const resultados = await bench.compare(...tareas, OPS);

  // Se comprueba que TODO se midió: si una operación fallara o se colgara, el
  // resultado estaría incompleto y la tabla de arriba estaría mintiendo.
  expect(esperadas).toHaveLength(CASOS.length * 2);
  for (const op of esperadas) {
    expect(resultados.get(op) ?? null, `no se midió: ${op}`).not.toBeNull();
  }
});

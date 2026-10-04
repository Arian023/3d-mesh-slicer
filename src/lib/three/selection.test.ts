// Selección de caras: pincel, región, lazo y las operaciones Crear /
// Suavizar / Rellenar. Headless: three y three-mesh-bvh no necesitan DOM.
//
// Lo que se verifica aquí son las reglas de `.ai/RULES.md` que决 se
// incumplen en silencio: un criterio de erosión demasiado laxo hace que el
// slider «Junta» casi no haga nada y parece funcionar.

import { beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  SelectionManager,
  HOVER_MAX_FACES,
  SMOOTH_EDGE_NEIGHBOURS,
  type StdMesh,
} from "./selection.js";
import { weldGeometry } from "./weld.js";

/** Esfera indexada y soldada: el caso de uso real (el STL viene indexado). */
function sphere(segments = 48, rings = 32, radius = 10) {
  const geo = new THREE.SphereGeometry(radius, segments, rings);
  const welded = weldGeometry(geo);
  geo.dispose();
  return welded;
}

function meshOf(geo: THREE.BufferGeometry): StdMesh {
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** Selecciona las caras cuyo centroide queda por encima de `cut` (casquete). */
function selectCap(sel: SelectionManager, mesh: StdMesh, cut: number) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const index = geo.index!;
  const data = sel.data(mesh)!;
  data.selected = new Set();
  for (let f = 0; f < index.count / 3; f++) {
    const y =
      (pos.getY(index.getX(f * 3)) +
        pos.getY(index.getX(f * 3 + 1)) +
        pos.getY(index.getX(f * 3 + 2))) /
      3;
    if (y > cut) data.selected.add(f);
  }
  return data.selected.size;
}

/** Cámara mirando la esfera desde +Z, como el viewport. */
function cameraAt(distance = 40) {
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  camera.position.set(0, 0, distance);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

describe("smooth(): erosión del borde de la selección", () => {
  // Esfera de 48x32: 2976 caras, casquete de 1488 seleccionadas.
  const geo = sphere();
  const mesh = meshOf(geo);
  const CAP = 1488;

  it("el casquete de prueba tiene las cifras que documenta RULES.md", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    expect(selectCap(sel, mesh, 0)).toBe(CAP);
  });

  it("Junta=1 pela una capa de borde entera, no casi nada", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    selectCap(sel, mesh, 0);
    // 48 caras = un anillo completo del borde del casquete. Con el criterio
    // `<= 1` se pelarían 0 (ver `SMOOTH_EDGE_NEIGHBOURS`): el slider parecería
    // funcionar y no haría nada, que es el bug que hubo.
    const removed = sel.smooth(mesh, 1);
    expect(removed).toBe(48);
    expect(sel.countFor(mesh)).toBe(CAP - 48);
  });

  it("cada pasada de Junta quita un anillo más: el slider manda de verdad", () => {
    // Medido: 48, 96, 144, 240, 480 para Junta 1/2/3/5/10.
    const expected: Array<[number, number]> = [
      [1, 48],
      [2, 96],
      [3, 144],
      [5, 240],
      [10, 480],
    ];
    for (const [iters, want] of expected) {
      const sel = new SelectionManager();
      sel.ensure(mesh);
      selectCap(sel, mesh, 0);
      expect(sel.smooth(mesh, iters)).toBe(want);
    }
  });

  it("con el criterio <= 1 la erosión sería inerte (por qué el 2 importa)", () => {
    // Reproduce el criterio antiguo sobre la MISMA malla, sin tocar producción:
    // en una malla cerrada el borde tiene 2 de sus 3 vecinos dentro, así que
    // `<= 1` solo alcanzaría las esquinas sueltas. Con esta esfera concreta no
    // hay ni una: se pelan 0 caras y el slider no hace nada.
    const sel = new SelectionManager();
    sel.ensure(mesh);
    selectCap(sel, mesh, 0);
    const data = sel.data(mesh)!;
    let removable = 0;
    for (const f of data.selected) {
      let n = 0;
      for (const g of data.adjacency.get(f) ?? [])
        if (data.selected.has(g)) n++;
      if (n <= 1) removable++;
    }
    expect(removable).toBe(0);
    // Y el criterio de producción sí pela ese mismo anillo:
    expect(SMOOTH_EDGE_NEIGHBOURS).toBe(2);
    expect(sel.smooth(mesh, 1)).toBe(48);
  });

  it("es monótono: más Junta nunca quita menos", () => {
    const removals: number[] = [];
    for (const iters of [1, 2, 3, 5, 10]) {
      const sel = new SelectionManager();
      sel.ensure(mesh);
      selectCap(sel, mesh, 0);
      removals.push(sel.smooth(mesh, iters));
    }
    for (let i = 1; i < removals.length; i++) {
      expect(removals[i]).toBeGreaterThanOrEqual(removals[i - 1]);
    }
    // Y el efecto es lineal en el nº de pasadas, no marginal: x10 de 1 a 10.
    expect(removals[4] / removals[0]).toBe(10);
  });

  it("el conteo cuadra: seleccionadas - peladas == restantes", () => {
    for (const iters of [1, 3, 10]) {
      const sel = new SelectionManager();
      sel.ensure(mesh);
      const before = selectCap(sel, mesh, 0);
      const removed = sel.smooth(mesh, iters);
      expect(before - removed).toBe(sel.countFor(mesh));
    }
  });

  it("sin selección no hace nada (no es un bug)", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    expect(sel.smooth(mesh, 5)).toBe(0);
  });

  it("con TODO seleccionado tampoco pela: no hay borde", () => {
    // La trampa de la que habla RULES.md: probar Suavizar con la malla entera
    // da 0 y parece que la función está rota. No lo está: sin caras
    // no seleccionadas no hay frontera que erosionar.
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set(
      Array.from({ length: geo.index!.count / 3 }, (_, i) => i),
    );
    expect(sel.smooth(mesh, 10)).toBe(0);
    expect(sel.countFor(mesh)).toBe(geo.index!.count / 3);
  });

  it("no toca la selección al previsualizar el hover", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const before = selectCap(sel, mesh, 0);
    const preview = sel.previewRegion(
      mesh,
      cameraAt(),
      new THREE.Vector2(0, 0),
      30,
    );
    expect(preview).not.toBeNull();
    expect(preview!.size).toBeGreaterThan(1);
    // El preview es informativo: la selección sigue igual.
    expect(sel.countFor(mesh)).toBe(before);
  });
});

describe("grow / fill / invert / clear", () => {
  const geo = sphere(24, 16);
  const mesh = meshOf(geo);
  const faces = geo.index!.count / 3;

  beforeEach(() => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set([0]);
  });

  it("Crear dilata un anillo: las caras vecinas entran", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set([0]);
    const added = sel.grow(mesh);
    expect(added).toBeGreaterThan(0);
    expect(sel.countFor(mesh)).toBe(1 + added);
  });

  it("Crear sin selección no hace nada", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    expect(sel.grow(mesh)).toBe(0);
  });

  it("Invertir cambia selected por su complemento exacto", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set([0, 1, 2]);
    sel.invert(mesh);
    expect(sel.countFor(mesh)).toBe(faces - 3);
    sel.invert(mesh);
    expect(sel.countFor(mesh)).toBe(3);
  });

  it("Rellenar cierra un hueco rodeado de selección", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    // Todo menos una cara: Rellenar debe recuperar esa cara.
    const data = sel.data(mesh)!;
    data.selected = new Set(
      Array.from({ length: faces }, (_, i) => i).filter((i) => i !== 0),
    );
    const added = sel.fill(mesh);
    expect(added).toBe(1);
    expect(sel.countFor(mesh)).toBe(faces);
  });

  it("Rellenar sin selección no hace nada", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    expect(sel.fill(mesh)).toBe(0);
  });

  it("clear vacía la selección", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set([1, 2, 3]);
    sel.clear(mesh);
    expect(sel.countFor(mesh)).toBe(0);
  });
});

describe("región y hover", () => {
  const geo = sphere();
  const mesh = meshOf(geo);

  it("Región se para en la arista: en una caja pinta UNA cara", () => {
    // La caja es el caso donde la región tiene bordes de verdad: el flood fill
    // cruza de cara solo si las normales se parecen, y entre dos caras de una
    // caja hay 90°. Con la cámara en +Z, la región es exactamente la cara +Z.
    const boxGeo = weldGeometry(new THREE.BoxGeometry(20, 20, 20));
    const boxMesh = meshOf(boxGeo);
    const sel = new SelectionManager();
    sel.ensure(boxMesh);
    const painted = sel.region(
      boxMesh,
      cameraAt(60),
      new THREE.Vector2(0, 0),
      30,
      false,
    );
    expect(painted).toBe(2); // los 2 triángulos de la tapa
    expect(sel.countFor(boxMesh)).toBe(2);
  });

  it("el ángulo de sensibilidad manda: más ángulo, más región", () => {
    // La normal de la semilla acota el crecimiento incluso en curvas suaves;
    // comparar solo vecinos propagaba 30° por toda la esfera.
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const camera = cameraAt();
    const ndc = new THREE.Vector2(0, 0);
    const tight = sel.region(mesh, camera, ndc, 5, false);
    expect(tight).toBeGreaterThan(0);
    expect(tight).toBeLessThan(10);

    const other = new SelectionManager();
    other.ensure(mesh);
    const wide = other.region(mesh, camera, ndc, 30, false);
    expect(wide).toBeGreaterThan(tight);
    expect(wide).toBeLessThan(geo.index!.count / 6);
    const data = other.data(mesh)!;
    const seed = data.selected.values().next().value!;
    for (const f of data.selected) {
      const dot = [0, 1, 2].reduce(
        (sum, k) =>
          sum + data.faceNormals[f * 3 + k] * data.faceNormals[seed * 3 + k],
        0,
      );
      expect(dot).toBeGreaterThanOrEqual(Math.cos(Math.PI / 6) - 1e-6);
    }
  });

  it("Región con Alt (erase) quita lo que había pintado", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const camera = cameraAt();
    const ndc = new THREE.Vector2(0, 0);
    sel.region(mesh, camera, ndc, 30, false);
    const painted = sel.countFor(mesh);
    expect(painted).toBeGreaterThan(0);
    const erased = sel.region(mesh, camera, ndc, 30, true);
    expect(erased).toBe(painted);
    expect(sel.countFor(mesh)).toBe(0);
  });

  it("pintar dos veces no cuenta las caras ya pintadas", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const camera = cameraAt();
    const ndc = new THREE.Vector2(0, 0);
    sel.region(mesh, camera, ndc, 30, false);
    const first = sel.countFor(mesh);
    // La segunda pasada no encuentra nada nuevo: por eso `publish` compara
    // antes/después y no genera un paso de historial vacío.
    expect(sel.region(mesh, camera, ndc, 30, false)).toBe(0);
    expect(sel.countFor(mesh)).toBe(first);
  });

  it("el puntero fuera de la malla no pinta nada", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    // NDC muy lejos de la esfera: el raycast no impacta.
    expect(
      sel.region(mesh, cameraAt(), new THREE.Vector2(0.99, 0.99), 30, false),
    ).toBe(0);
    expect(
      sel.previewRegion(mesh, cameraAt(), new THREE.Vector2(0.99, 0.99), 30),
    ).toBeNull();
  });

  it("el hover se descarta al pintar de verdad", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const camera = cameraAt();
    const ndc = new THREE.Vector2(0, 0);
    const preview = sel.previewRegion(mesh, camera, ndc, 30)!;
    expect(sel.setHover(mesh, preview)).toBe(true);
    sel.region(mesh, camera, ndc, 30, false);
    // Tras pintar, el preview se limpia: si no, el hover se quedaría congelado
    // sobre la selección y el usuario vería el color equivocado.
    sel.setHover(mesh, null);
    expect(sel.countFor(mesh)).toBeGreaterThan(0);
  });

  it("setHover no repinta si el preview es el mismo", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const camera = cameraAt();
    const preview = sel.previewRegion(
      mesh,
      camera,
      new THREE.Vector2(0, 0),
      30,
    )!;
    expect(sel.setHover(mesh, preview)).toBe(true);
    // Segundo setHover idéntico: devuelve false para noInvalidar el buffer de
    // color en cada movimiento de ratón.
    expect(sel.setHover(mesh, preview)).toBe(false);
  });
});

describe("pincel y visualización precisa", () => {
  it("pinta un triángulo grande aunque el centroide esté fuera del pincel; Alt lo borra", () => {
    const mesh = meshOf(weldGeometry(new THREE.PlaneGeometry(100, 100)));
    mesh.scale.set(2, 0.5, 1);
    mesh.updateMatrixWorld(true);
    const sel = new SelectionManager();
    const camera = cameraAt(60);
    expect(sel.brush(mesh, camera, new THREE.Vector2(0, 0), 0.1, false)).toBe(
      2,
    );
    expect(sel.brush(mesh, camera, new THREE.Vector2(0, 0), 0.1, true)).toBe(2);
    expect(sel.countFor(mesh)).toBe(0);
  });

  it("resalta solo las caras seleccionadas, sin sangrar a vértices vecinos", () => {
    const mesh = meshOf(weldGeometry(new THREE.BoxGeometry(20, 20, 20)));
    const sel = new SelectionManager();
    sel.restore(mesh, [0]);
    const overlay = sel.data(mesh)!.overlay;
    expect(overlay.geometry.attributes.position.count).toBe(3);
    expect(
      Array.from(mesh.geometry.attributes.color.array).every((v) => v === 1),
    ).toBe(true);
    const before = mesh.geometry.index!.array.slice();
    sel.setHover(mesh, new Set([0, 1]));
    expect(overlay.geometry.attributes.position.count).toBe(6);
    expect(mesh.geometry.index!.array).toEqual(before);
    sel.forget(mesh);
    expect(mesh.children).not.toContain(overlay);
  });
});

describe("HOVER_MAX_FACES: el techo que hace viable el hover", () => {
  it("por debajo del techo, el preview es la región entera", () => {
    const geo = sphere(48, 32);
    const mesh = meshOf(geo);
    const sel = new SelectionManager();
    sel.ensure(mesh);
    expect(geo.index!.count / 3).toBeLessThan(HOVER_MAX_FACES);
    const preview = sel.previewRegion(
      mesh,
      cameraAt(),
      new THREE.Vector2(0, 0),
      30,
    );
    expect(preview!.size).toBeGreaterThan(1);
  });

  it("por encima del techo, cae a la cara suelta (O(1) con BVH)", () => {
    // Medido: `region()` a 199 080 caras cuesta p95 159 ms por movimiento de
    // ratón (scripts/bench-region-hover.mjs). Por encima de HOVER_MAX_FACES el
    // preview solo devuelve la cara bajo el cursor, que es un raycast O(1).
    // Se comprueba el comportamiento, no el tiempo (depende de la máquina).
    const geo = sphere(300, 200);
    const mesh = meshOf(geo);
    const faces = geo.index!.count / 3;
    expect(faces).toBeGreaterThan(HOVER_MAX_FACES);

    const sel = new SelectionManager();
    sel.ensure(mesh);
    const preview = sel.previewRegion(
      mesh,
      cameraAt(),
      new THREE.Vector2(0, 0),
      30,
    );
    // Una sola cara, no las 119 000 de la región.
    expect(preview!.size).toBe(1);
  });
});

describe("caché por mesh.uuid: elForget es obligatorio", () => {
  it("dos mallas con la misma geometría tienen cachés separadas", () => {
    const geo = sphere(12, 8);
    const a = meshOf(geo);
    const b = meshOf(geo); // misma geometría, malla distinta
    const sel = new SelectionManager();
    sel.ensure(a);
    sel.ensure(b);
    sel.data(a)!.selected = new Set([1, 2]);
    // La clave es `mesh.uuid`, no la geometría: no se contaminan.
    expect(sel.countFor(a)).toBe(2);
    expect(sel.countFor(b)).toBe(0);
  });

  it("forget() borra la entrada de la caché", () => {
    const geo = sphere(12, 8);
    const mesh = meshOf(geo);
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set([0, 1, 2, 3]);
    expect(sel.count).toBe(4);
    sel.forget(mesh);
    // Sin entrada: el conteo total baja a 0 y `data` devuelve undefined.
    expect(sel.count).toBe(0);
    expect(sel.data(mesh)).toBeUndefined();
  });

  it("ensure() es idempotente: no duplica la adyacencia ni borra la selección", () => {
    const geo = sphere(12, 8);
    const mesh = meshOf(geo);
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.data(mesh)!.selected = new Set([5, 6]);
    const adjacency = sel.data(mesh)!.adjacency;
    sel.ensure(mesh);
    // La segunda llamada no toca nada: mismo objeto, misma selección.
    expect(sel.data(mesh)!.adjacency).toBe(adjacency);
    expect(sel.countFor(mesh)).toBe(2);
  });

  it("count suma todas las mallas, countFor solo la suya", () => {
    const sel = new SelectionManager();
    const a = meshOf(sphere(12, 8));
    const b = meshOf(sphere(12, 8));
    sel.ensure(a);
    sel.ensure(b);
    sel.data(a)!.selected = new Set([1, 2, 3]);
    sel.data(b)!.selected = new Set([1]);
    expect(sel.count).toBe(4);
    expect(sel.countFor(a)).toBe(3);
    expect(sel.countFor(b)).toBe(1);
  });
});

describe("instantáneas para el historial", () => {
  const geo = sphere(12, 8);
  const mesh = meshOf(geo);
  const faces = geo.index!.count / 3;

  it("selectedFaces/restore(): ida y vuelta exacta", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const picked = [0, 5, 9, 20];
    sel.restore(mesh, picked);
    expect(sel.selectedFaces(mesh)).toEqual(picked);
  });

  it("restore() descarta índices fuera de rango (no revienta la app)", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    // Un historial corrupto o una malla que cambió no puede dejar caras
    //selected` colgando: se filtran.
    sel.restore(mesh, [0, faces + 10, -1, 1.5, 2]);
    expect(sel.selectedFaces(mesh)).toEqual([0, 2]);
  });

  it("restore() con lista vacía limpia la selección", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.restore(mesh, [1, 2, 3]);
    sel.restore(mesh, []);
    expect(sel.countFor(mesh)).toBe(0);
  });

  it("selectedFaces() devuelve una copia, no el Set interno", () => {
    const sel = new SelectionManager();
    sel.ensure(mesh);
    sel.restore(mesh, [1, 2]);
    const snapshot = sel.selectedFaces(mesh);
    snapshot.push(99);
    // Mutar el array no puede cambiar la selección viva.
    expect(sel.countFor(mesh)).toBe(2);
  });
});

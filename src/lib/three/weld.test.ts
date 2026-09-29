// Soldadura de vértices: la regla que, si se rompe, rompe todo lo demás en
// silencio. Cada `expect` de este fichero existe porque su fallo NO da error,
// solo deja la aplicación inerte (Región que no pinta, booleanos que fallan).

import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { weldGeometry, WELD_TOLERANCE } from "./weld.js";
import { SelectionManager, type StdMesh } from "./selection.js";
import { geometryToManifold } from "./manifold-core.js";
import type { ManifoldModule } from "./manifold-core.js";

/** Caja indexada de `size`, como la que usa three. */
function box(size: number) {
  return new THREE.BoxGeometry(size, size, size);
}

/**
 * STL binario de una caja, tal como lo da cualquier escáner: geometría **no
 * indexada** con normal y uv por cara, que es justo lo que impide que
 * `mergeVertices` fusione algo.
 */
function boxSTL(size: number): ArrayBuffer {
  const soup = box(size).toNonIndexed();
  soup.deleteAttribute("normal");
  soup.computeVertexNormals();
  // Las UV se derivan de la posición, como las mete un escáner: un mismo
  // vértice compartido por dos caras tiene UV distintas en cada una. Con
  // todas las UV a cero, el `mergeVertices` ingenuo fusionaría 36->24 y
  // el test pasaría sin demostrar lo que dice.
  const pos = soup.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i);
    uv[i * 2 + 1] = pos.getY(i);
  }
  soup.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const data = new STLExporter().parse(new THREE.Mesh(soup), {
    binary: true,
  }) as DataView;
  soup.dispose();
  // `parse` devuelve un DataView: hay que copiar por offset/longitud, si no
  // `Buffer.from` se queda con un backing buffer mayor que los datos.
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return bytes.slice().buffer as ArrayBuffer;
}

/** Pasa una geometría por un STL binario y vuelve a leerla: la sopa real. */
function stlOf(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const data = new STLExporter().parse(new THREE.Mesh(geo), {
    binary: true,
  }) as DataView;
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new STLLoader().parse(bytes.slice().buffer as ArrayBuffer);
}

/** Malla del tipo que espera `SelectionManager`. */
function stdMeshOf(geo: THREE.BufferGeometry): StdMesh {
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
}

/** ¿Cuántas caras tienen al menos un vecino compartido? */
function adjacencyRatio(mesh: StdMesh) {
  const sel = new SelectionManager();
  sel.ensure(mesh);
  const data = sel.data(mesh)!;
  let withNeighbour = 0;
  for (const [, n] of data.adjacency) if (n.length > 0) withNeighbour++;
  return withNeighbour / data.faceCount;
}

describe("weldGeometry", () => {
  it("reduce la caja de 36 vértices (indexada) a 8", () => {
    const welded = weldGeometry(box(20), { computeNormals: false });
    expect(welded.attributes.position.count).toBe(8);
    expect(welded.index!.count / 3).toBe(12);
  });

  it("fusiona un STL (sopa con normal por cara) donde el merge ingenuo no", () => {
    const raw = new STLLoader().parse(boxSTL(20));
    // El dato clave: el STLLoader devuelve 36 vértices SIN índice.
    expect(raw.index).toBeNull();
    expect(raw.attributes.position.count).toBe(36);

    // `mergeVertices` sin borrar la normal fusiona solo lo que comparten
    // posición Y normal: dentro de una cara plana las normales coinciden, así
    // que fusiona parcialmente 36->24. En una malla curva (donde cada cara tiene su
    // propia normal) no fusiona casi nada: 2160->1488 en vez de 2160->362.
    // El resultado es intermedio y por eso engaña: la malla parece soldada.
    const naive = mergeVertices(raw, WELD_TOLERANCE);
    expect(naive.attributes.position.count).toBe(24);
    expect(naive.attributes.position.count).not.toBe(8);

    // Con el procedimiento correcto, los 8 vértices de verdad.
    const welded = weldGeometry(raw);
    expect(welded.attributes.position.count).toBe(8);
    expect(welded.index!.count / 3).toBe(12);
    raw.dispose();
    naive.dispose();
  });

  it("en malla curva el merge ingenuo deja casi todos los vértices sueltos", () => {
    // Es el caso real de un escaneo: sin `deleteAttribute('normal')` la malla
    // aparenta estar soldada (2160 -> 1488) pero le falta el 45% de los
    // vértices, y la adyacencia sale incompleta.
    const sphere = new THREE.SphereGeometry(10, 24, 16);
    const raw = stlOf(sphere);
    expect(raw.attributes.position.count).toBe(2160);
    expect(
      mergeVertices(raw.clone(), WELD_TOLERANCE).attributes.position.count,
    ).toBe(1488);
    expect(
      weldGeometry(raw, { computeNormals: false }).attributes.position.count,
    ).toBe(362);
  });

  it("soldadura posicional también con OBJ (sopa con normal y uv)", () => {
    const obj = new OBJLoader().parse(
      [
        "o caja",
        "v -10 -10 -10",
        "v 10 -10 -10",
        "v 10 10 -10",
        "v -10 10 -10",
        "f 1 2 3",
        "f 1 3 4",
      ].join("\n"),
    );
    const mesh0 = obj.children[0] as THREE.Mesh<THREE.BufferGeometry>;
    expect(mesh0.geometry.index).toBeNull();
    const welded = weldGeometry(mesh0.geometry);
    // 4 vértices distintos, indexados: sin esto el OBJ daría 12.
    expect(welded.attributes.position.count).toBe(4);
    expect(welded.index!.count / 3).toBe(2);
  });

  it("no modifica ni destruye la geometría de entrada", () => {
    const geo = box(20);
    const before = geo.attributes.position.count;
    const welded = weldGeometry(geo);
    expect(geo.attributes.position.count).toBe(before);
    expect(geo.index).not.toBeNull();
    welded.dispose();
    geo.dispose();
  });

  it("acepta geometría ya indexada (3MF) sin perder caras", () => {
    const welded = weldGeometry(box(20), { computeNormals: false });
    expect(welded.index!.count / 3).toBe(12);
    expect(welded.attributes.position.count).toBe(8);
  });

  it("recalcula normales por defecto y las omite si se pide", () => {
    const soup = box(20).toNonIndexed();
    soup.deleteAttribute("normal");
    soup.deleteAttribute("uv");
    expect(soup.getAttribute("normal")).toBeUndefined();
    const withNormals = weldGeometry(soup);
    expect(withNormals.getAttribute("normal")).toBeDefined();
    const without = weldGeometry(soup, { computeNormals: false });
    expect(without.getAttribute("normal")).toBeUndefined();
  });

  it("respeta la tolerancia de 1e-4: más cerca funde, más lejos no", () => {
    // Un único par de vértices duplicados, separados `d`.
    expect(weldedCount(0)).toBe(5); // idénticos: 6 -> 5
    expect(weldedCount(0.00001)).toBe(5); // 10x más cerca que la tolerancia
    expect(weldedCount(0.0002)).toBe(6); // 2x más lejos: NO funde
    expect(weldedCount(0.01)).toBe(6);
  });
});

/** Dos triángulos con un único vértice compartido, separado `d` en X. */
function weldedCount(d: number): number {
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array([
        0,
        0,
        0,
        10,
        0,
        0,
        0,
        10,
        0, // triángulo 1
        d,
        0,
        0,
        20,
        0,
        0,
        20,
        10,
        0, // triángulo 2
      ]),
      3,
    ),
  );
  return weldGeometry(g, { computeNormals: false }).attributes.position.count;
}

describe("la soldadura es lo que hace que el resto de la app funcione", () => {
  let mod: ManifoldModule;
  beforeAll(async () => {
    const Manifold = (await import("manifold-3d")).default;
    mod = await Manifold();
    mod.setup();
  });

  it("sin soldar NO hay adyacencia: Región/Suavizar quedan inertes", () => {
    const raw = new STLLoader().parse(boxSTL(20));
    // 0% de caras con vecino: la selección no puede crecer de una cara a la
    // siguiente, y por eso Región pinta 1 triángulo y Suavizar no hace nada.
    expect(adjacencyRatio(stdMeshOf(raw))).toBe(0);

    // Soldada, todas las caras tienen vecino y la región se propaga.
    const welded = weldGeometry(raw);
    expect(adjacencyRatio(stdMeshOf(welded))).toBe(1);
  });

  it("Manifold aguanta la sopa gracias a su propio merge() (no a la soldadura)", () => {
    // Dato medido, y contraintuitivo: `geometryToManifold` llama a
    // `mesh.merge()` antes de `ofMesh`, así que el WASM suelda por su cuenta y
    // la malla entra bien aunque venga sin soldar (8000 mm³, 12 triángulos).
    // La soldadura de la app no protege a Manifold: lo que protege es la
    // SELECCIÓN, que necesita la adyacencia calculada aquí arriba.
    const raw = new STLLoader().parse(boxSTL(20));
    const soup = geometryToManifold(mod, raw);
    expect(soup.status()).toBe("NoError");
    expect(soup.volume()).toBeCloseTo(8000, 0);

    // Y por soldar tampoco se pierde geometría: mismo volumen y mismo nº de
    // triángulos que la sopa.
    const welded = geometryToManifold(mod, weldGeometry(raw));
    expect(welded.volume()).toBeCloseTo(8000, 0);
    expect(welded.numTri()).toBe(soup.numTri());
  });

  it("sigue rechazando la malla que de verdad no es estanca", () => {
    // Aquí sí: un cubo al que se le quita una cara tiene un borde abierto, y ni
    // `merge()` ni la soldadura pueden arreglarlo. El mensaje tiene que ser
    // legible, porque es lo que ve el usuario.
    const open = weldGeometry(box(20), { computeNormals: false });
    // Se eliminan los 2 triángulos de la cara +X (últimos del índice de BoxGeometry).
    const kept = open.index!.array.filter((_, i) => i < open.index!.count - 6);
    const holed = new THREE.BufferGeometry();
    holed.setAttribute("position", open.getAttribute("position"));
    holed.setIndex(Array.from(kept));
    expect(() => geometryToManifold(mod, holed)).toThrow(/no es estanca/i);
  });
});

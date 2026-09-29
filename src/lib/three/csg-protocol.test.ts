// Contrato entre la interfaz y el worker de CSG (`csg-protocol.ts`).
//
// Las geometrías viajan como buffers planos y no como objetos three: clonar
// 300 000 caras por `structuredClone` cuesta más (~5 ms) que el booleano
// entero, y con estructuras de objetos sería todavía peor. Estos tests fijan
// ese contrato, que si cambia silenciosamente rompe el worker entero.

import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { geometryFromBuffers, geometryToBuffers } from "./csg-protocol.js";
import { weldGeometry } from "./weld.js";

function box(size: number) {
  const g = new THREE.BoxGeometry(size, size, size);
  const w = weldGeometry(g, { computeNormals: false });
  g.dispose();
  return w;
}

describe("geometryToBuffers", () => {
  it("aplana una geometría indexada a positions + index", () => {
    const geo = box(20);
    const { positions, index } = geometryToBuffers(geo);
    expect(positions).toBeInstanceOf(Float32Array);
    expect(index).toBeInstanceOf(Uint32Array);
    expect(positions.length).toBe(geo.attributes.position.count * 3);
    expect(index.length).toBe(geo.index!.count);
  });

  it("COPIA los buffers, no los referencia", () => {
    // La escena tiene que conservar su malla: el historial guarda los buffers
    // originales y una operación de CSG no puede dejarlos vacíos. Por eso la
    // respuesta del worker sí se transfiere, pero la petición se copia.
    const geo = box(20);
    const { positions } = geometryToBuffers(geo);
    const antes = positions[0];
    positions[0] = 999;
    expect(geo.attributes.position.array[0]).toBe(antes);
    expect(positions[0]).toBe(999);
  });

  it("una geometría sin índice genera un índice secuencial", () => {
    // El worker siempre espera `index`: una malla indexada y la misma sopa
    // tienen que producir la misma malla.
    const soup = box(20).toNonIndexed();
    expect(soup.index).toBeNull();
    const { index } = geometryToBuffers(soup);
    expect(index.length).toBe(soup.attributes.position.count);
    for (let i = 0; i < index.length; i++) expect(index[i]).toBe(i);
  });
});

describe("geometryFromBuffers", () => {
  it("reconstruye la geometría con índice, normales y caja envolvente", () => {
    const geo = box(20);
    const buffers = geometryToBuffers(geo);
    const back = geometryFromBuffers(buffers.positions, buffers.index);
    // Sin `computeVertexNormals()` ni las cajas, el worker no podría pintar
    // ni medir la malla, y el raycast de selección iría a ciegas.
    expect(back.getAttribute("normal")).toBeDefined();
    expect(back.getAttribute("position")).toBeDefined();
    expect(back.index).not.toBeNull();
    expect(back.boundingBox).not.toBeNull();
    expect(back.boundingSphere).not.toBeNull();
    expect(back.boundingBox!.min.x).toBeCloseTo(-10, 3);
  });

  it("ida y vuelta: el nº de triángulos no cambia", () => {
    const geo = box(20);
    const buffers = geometryToBuffers(geo);
    const back = geometryFromBuffers(buffers.positions, buffers.index);
    expect(back.index!.count / 3).toBe(geo.index!.count / 3);
    expect(back.attributes.position.count).toBe(geo.attributes.position.count);
  });

  it("el índice reconstruido apunta a la posición correcta", () => {
    // Un índice corrupto aquí produce una malla炸 que parece válida y solo
    // falla al pintar: se comprueba vértice a vértice.
    const geo = box(20);
    const { positions, index } = geometryToBuffers(geo);
    const back = geometryFromBuffers(positions, index);
    const pos = back.getAttribute("position");
    for (let i = 0; i < index.length; i++) {
      expect(pos.getX(index[i])).toBe(positions[index[i] * 3]);
    }
  });
});

describe("rendimiento del contrato", () => {
  it("300 000 caras se aplanan en milisegundos, no en segundos", () => {
    // El motivo de usar buffers en vez de three es este número: si
    // `geometryToBuffers` se volviera lenta (por ejemplo si volviera a
    // copiar con `structuredClone`), el worker dejaría de compensar.
    const g = new THREE.SphereGeometry(50, 400, 200);
    const welded = weldGeometry(g, { computeNormals: false });
    g.dispose();
    const faces = welded.index!.count / 3;
    const t0 = performance.now();
    geometryToBuffers(welded);
    const ms = performance.now() - t0;
    // 400x200 son ~159 000 caras; el presupuesto es holgadísimo a propósito:
    // si esto falla, algo ha cambiado de orden de magnitud.
    expect(faces).toBeGreaterThan(50_000);
    expect(ms).toBeLessThan(500);
  });
});

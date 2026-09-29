// Persistencia de sesión (`session.ts`): solo se prueban las partes puras.
// IndexedDB no existe en Node; el envoltorio (`save/loadSession`) es
// best-effort y se verifica en navegador (ver docs/DEPLOY.md).
import { describe, expect, it } from "vitest";
import {
  estimateSnapshotBytes,
  isValidSnapshot,
  MAX_PERSIST_BYTES,
} from "./session.js";
import type { PieceSnapshot } from "./history.svelte.js";

function piece(nVerts: number, nIdx: number, nSel: number): PieceSnapshot {
  return {
    id: "pieza-1",
    name: "caja.stl",
    color: "#6750a4",
    visible: true,
    position: [0, 0, 0],
    quaternion: [0, 0, 0, 1],
    scale: [1, 1, 1],
    positions: new Float32Array(nVerts * 3),
    index: new Uint32Array(nIdx),
    selected: Array.from({ length: nSel }, (_, i) => i),
  };
}

describe("session: estimación de tamaño", () => {
  it("suma posiciones + índice + selección", () => {
    // 10 vértices (120 B) + 30 índices (120 B) + 4 caras (32 B).
    expect(estimateSnapshotBytes([piece(10, 30, 4)])).toBe(120 + 120 + 32);
  });

  it("una escena vacía pesa 0", () => {
    expect(estimateSnapshotBytes([])).toBe(0);
  });

  it("el tope deja margen sobre el escaneo real (~50 MB en memoria)", () => {
    expect(MAX_PERSIST_BYTES).toBeGreaterThan(50 * 1024 * 1024);
  });
});

describe("session: validación de lo leído", () => {
  it("acepta una instantánea bien formada", () => {
    expect(isValidSnapshot([piece(8, 36, 0)])).toBe(true);
  });

  it("rechaza basura del almacén", () => {
    expect(isValidSnapshot(null)).toBe(false);
    expect(isValidSnapshot({})).toBe(false);
    expect(isValidSnapshot([{ id: 1 }])).toBe(false);
    expect(
      isValidSnapshot([{ ...piece(8, 36, 0), positions: [0, 1, 2] }]),
    ).toBe(false);
  });
});

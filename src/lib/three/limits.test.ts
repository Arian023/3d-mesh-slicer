// Topes de subida (`limits.ts`): rechazo previo a lectura y piezas por archivo.
import { describe, expect, it } from "vitest";
import {
  checkUploadSize,
  formatMB,
  MAX_DECOMPRESSED_BYTES,
  MAX_MODEL_BYTES,
  MAX_PIECES_PER_FILE,
  MAX_TRIS_PER_PIECE,
} from "./limits.js";

describe("limits: topes de subida", () => {
  it("acepta archivos dentro del tope", () => {
    expect(() => checkUploadSize(0, "vacio.stl")).not.toThrow();
    expect(() => checkUploadSize(15 * 1024 * 1024, "scan.stl")).not.toThrow();
    expect(() => checkUploadSize(MAX_MODEL_BYTES, "tope.stl")).not.toThrow();
  });

  it("rechaza archivos que superan el tope sin leerlos", () => {
    expect(() => checkUploadSize(MAX_MODEL_BYTES + 1, "grande.stl")).toThrow(
      /máximo es 300 MB/,
    );
  });

  it("rechaza tamaños no numéricos", () => {
    expect(() => checkUploadSize(NaN, "raro.stl")).toThrow(/tamaño/);
  });

  it("los topes dejan margen sobre el escaneo real (15 MB / 300k caras)", () => {
    expect(MAX_MODEL_BYTES).toBeGreaterThan(15 * 1024 * 1024);
    expect(MAX_DECOMPRESSED_BYTES).toBeGreaterThan(MAX_MODEL_BYTES);
    expect(MAX_TRIS_PER_PIECE).toBeGreaterThan(300_000);
    expect(MAX_PIECES_PER_FILE).toBeGreaterThanOrEqual(256);
  });

  it("formatMB redondea a enteros", () => {
    expect(formatMB(15 * 1024 * 1024)).toBe("15 MB");
  });
});

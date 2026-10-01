// Los STL de `samples/` pasando por el pipeline REAL de la app:
//   carga → soldadura → BVH/adyacencia → Manifold
//
// Es la prueba de integración que sustituye a `scripts/verify-samples.mjs`:
// usa los ficheros que hay en el repo, así que un cambio que rompa la carga de
// un archivo de verdad se ve aquí y no en un `.mjs` aparte que nadie ejecuta.
//
// Los STL se generan con `scripts/make-samples.mjs` (primitivas de Manifold),
// así que son ESTANCOS por construcción: un STL de escáner real suele traer
// caras abiertas y los booleanos lo rechazarían.

import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import Manifold from "manifold-3d";
import { weldGeometry } from "./weld.js";
import { SelectionManager } from "./selection.js";
import {
  bakedWorldGeometry,
  geometryToManifold,
  type ManifoldModule,
} from "./manifold-core.js";

// `src/lib/three/` -> raíz del repo -> `samples/`
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SAMPLES = join(REPO, "samples");

let mod: ManifoldModule;

beforeAll(async () => {
  mod = await Manifold();
  mod.setup();
});

/** Carga un STL de `samples/` con el mismo pipeline que `engine.loadSTLBuffer`. */
function loadSample(name: string) {
  const bytes = readFileSync(join(SAMPLES, name));
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const raw = new STLLoader().parse(buffer);
  return { raw, welded: weldGeometry(raw) };
}

interface Loaded {
  geometry: THREE.BufferGeometry;
  triangles: number;
  vertices: number;
  /** Vértices del STL sin soldar: 3 por triángulo. */
  rawVertices: number;
  size: THREE.Vector3;
  manifold: ReturnType<typeof geometryToManifold>;
  adjacencyRatio: number;
}

function load(name: string): Loaded {
  const { raw, welded } = loadSample(name);
  const rawCount = raw.attributes.position.count;
  welded.computeBoundingBox();
  const size = welded.boundingBox!.getSize(new THREE.Vector3());
  const mesh = new THREE.Mesh(welded, new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);
  const sel = new SelectionManager();
  sel.ensure(mesh);
  const data = sel.data(mesh)!;
  let conVecino = 0;
  for (const [, n] of data.adjacency) if (n.length > 0) conVecino++;
  const manifold = geometryToManifold(
    mod,
    bakedWorldGeometry(welded, new THREE.Matrix4()),
  );
  return {
    geometry: welded,
    triangles: welded.index!.count / 3,
    vertices: welded.attributes.position.count,
    size,
    manifold,
    adjacencyRatio: conVecino / data.faceCount,
    rawVertices: rawCount,
  };
}

describe("samples/: el pipeline de carga de verdad", () => {
  it("todos los STL se soldan, se indexan y son válidos para Manifold", () => {
    for (const name of ["casa.stl", "faro.stl", "pinguino.stl"]) {
      const r = load(name);
      // Soldadura efectiva: el STL es sopa y sale indexado.
      expect(r.geometry.index, `${name} sin índice`).not.toBeNull();
      expect(r.vertices, `${name} no soldada`).toBeLessThan(r.rawVertices);
      // Adyacencia completa: sin esto Región/Crear/Suavizar no funcionan.
      expect(
        r.adjacencyRatio,
        `${name} con la adyacencia incompleta`,
      ).toBeGreaterThan(0.99);
      // Y el booleano lo acepta.
      expect(r.manifold.status(), `${name} rechazado por Manifold`).toBe(
        "NoError",
      );
      expect(r.manifold.volume()).toBeGreaterThan(0);
    }
  });
});

describe.each([
  { name: "casa.stl", size: [96, 105, 81], volume: 418_610.48 },
  { name: "faro.stl", size: [68, 163, 68.5], volume: 187_097.75 },
  { name: "pinguino.stl", size: [76, 116, 69], volume: 194_352.71 },
])("samples/$name", ({ name, size, volume }) => {
  it("es un único sólido cerrado con las dimensiones documentadas", () => {
    const r = load(name);
    const parts = r.manifold.decompose();
    expect(parts).toHaveLength(1);
    r.size.toArray().forEach((value, axis) => {
      expect(value).toBeCloseTo(size[axis]!, 1);
    });
    expect(r.manifold.volume()).toBeCloseTo(volume, 1);
    parts.forEach((part) => part.delete());
    r.manifold.delete();
    r.geometry.dispose();
  });

  it("el contador binario coincide con los triángulos cargados", () => {
    const bytes = readFileSync(join(SAMPLES, name));
    const triangles = bytes.readUInt32LE(80);
    const r = load(name);
    expect(bytes.length).toBe(84 + triangles * 50);
    expect(r.triangles).toBe(triangles);
    expect(r.rawVertices).toBe(triangles * 3);
    r.manifold.delete();
    r.geometry.dispose();
  });

  it.each([
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ] as const)(
    "el corte central (%i, %i, %i) conserva el volumen",
    (x, y, z) => {
      const r = load(name);
      const halves = r.manifold.splitByPlane([x, y, z], 0);
      for (const half of halves) {
        expect(half.status()).toBe("NoError");
        expect(half.isEmpty()).toBe(false);
        expect(half.volume()).toBeGreaterThan(0);
      }
      const total = halves[0].volume() + halves[1].volume();
      expect(
        Math.abs(total - r.manifold.volume()) / r.manifold.volume(),
      ).toBeLessThan(1e-6);
      halves.forEach((half) => half.delete());
      r.manifold.delete();
      r.geometry.dispose();
    },
  );

  it("un plano fuera del modelo deja una mitad vacía", () => {
    const r = load(name);
    const halves = r.manifold.splitByPlane([0, 1, 0], 10_000);
    expect(halves.some((half) => half.isEmpty())).toBe(true);
    expect(halves[0].volume() + halves[1].volume()).toBeCloseTo(
      r.manifold.volume(),
      1,
    );
    halves.forEach((half) => half.delete());
    r.manifold.delete();
    r.geometry.dispose();
  });
});

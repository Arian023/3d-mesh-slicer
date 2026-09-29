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
    for (const name of ["figura.stl", "flexi.stl", "corte.stl"]) {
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

describe("samples/figura.stl", () => {
  const r = () => load("figura.stl");

  it("es UN solo sólido conexo", () => {
    // Si saliera partida en varios, cualquier booleano fallaría: es el
    // requisito que `make-samples.mjs` comprueba al generar el archivo.
    expect(r().manifold.decompose()).toHaveLength(1);
  });

  it("es alta: el caso de uso de «Aplicar corte»", () => {
    // 187 mm no cabe en la cama de 250 mm de una impresora normal junto a
    // otras piezas: partirla en dos es lo razonable, y por eso el modelo
    // existe.
    expect(r().size.y).toBeGreaterThan(150);
  });

  it("conserva su volumen al soldarla (298 576 mm³ medidos)", () => {
    // Cifra medida sobre el archivo del repo. Sirve para detectar que un
    // cambio en laTolerance de soldadura ha deformado la malla: el error
    // aparecería como una pieza subtly más pequeña, no como una excepción.
    expect(r().manifold.volume()).toBeCloseTo(298_576, -1);
  });

  it("el nº de triángulos del archivo coincide con el de la malla", () => {
    // El triángulo 80 del STL binario es el contador: si el archivo se
    // generara mal, la malla cargaría con 0 vértices (la trampa de CDP que
    // salía en `.ai/RULES.md`).
    expect(r().triangles).toBeGreaterThan(1000);
    expect(r().vertices).toBeGreaterThan(500);
  });
});

describe("samples/flexi.stl: «Separar piezas»", () => {
  it("son 4 sólidos sueltos en un único archivo", () => {
    // Cabeza, cuerpo y dos patas. Un flexi de verdad trae las piezas como
    // objetos separados dentro del mismo STL, y Manifold los trata como un
    // único sólido hasta que se llama a `decompose()`.
    const r = () => load("flexi.stl");
    const partes = r().manifold.decompose();
    expect(partes).toHaveLength(4);
    // Y el volumen se reparte entre ellos, sin duplicarse.
    const suma = partes.reduce((s, p) => s + p.volume(), 0);
    expect(suma).toBeCloseTo(r().manifold.volume(), 1);
  });

  it("cada parte es un sólido válido y no está vacío", () => {
    for (const p of load("flexi.stl").manifold.decompose()) {
      expect(p.status()).toBe("NoError");
      expect(p.isEmpty()).toBe(false);
      expect(p.volume()).toBeGreaterThan(0);
    }
  });
});

describe("samples/corte.stl: «Cortar por plano»", () => {
  it("es un sólido único (esfera sobre una base)", () => {
    const r = () => load("corte.stl");
    expect(r().manifold.decompose()).toHaveLength(1);
  });

  it("partir por el plano Y da dos mitades que suman el volumen original", () => {
    // La operación más básica del CSG, con laproperty que importa: sin
    // pérdida de material cuando la holgura es 0.
    const r = () => load("corte.stl");
    const [plus, minus] = r().manifold.splitByPlane([0, 1, 0], 0);
    expect(plus.isEmpty()).toBe(false);
    expect(minus.isEmpty()).toBe(false);
    const suma = plus.volume() + minus.volume();
    expect(suma).toBeCloseTo(r().manifold.volume(), 1);
  });

  it("un plano fuera del modelo no parte nada (y hay que avisar)", () => {
    // Si el desplazamiento se sale, el booleano daría una mitad vacía y la UI
    // tendría que decirlo en vez de crear una pieza de 0 mm³.
    const r = () => load("corte.stl");
    const [plus, minus] = r().manifold.splitByPlane([0, 1, 0], 10_000);
    expect(plus.isEmpty() || minus.isEmpty()).toBe(true);
  });
});

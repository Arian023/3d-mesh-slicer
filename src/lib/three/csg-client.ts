// Cliente del worker de CSG: convierte la llamada en una promesa, encadena los
// mensajes de progreso y **cae al hilo principal si el worker no arranca**.
//
// El fallback importa porque el WASM dentro de un worker no se comporta igual
// en todos los navegadores, y en un bundle mal empaquetado puede fallar el
// `?url`. Preferimos una app lenta a una rota.
//
// Decisión: la PETICIÓN va como copia, no transferida. Medido, son ~5 MB para
// 300k caras y `structuredClone` los copia en ~5 ms, frente a los 3902 ms del
// booleano: no compensa complicar el código. La RESPUESTA sí se transfiere,
// porque son varios buffers y se nota más.

import * as THREE from "three";
import {
  geometryFromBuffers,
  type CsgGeometry,
  type CsgRequest,
  type CsgResponse,
  type CsgResult,
} from "./csg-protocol.js";
import {
  bakedWorldGeometry,
  buildPinSoup,
  expandSoupForClearance,
  extractBySelection,
  geometryToManifold,
  soupToManifold,
  splitThroughSelection,
  type Manifold,
  type ManifoldModule,
} from "./manifold-core.js";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { getManifoldModule, setWasmUrl } from "manifold-3d/lib/wasm.js";

export interface CsgOutput extends CsgResult {
  /** Piezas resultantes, listas para `engine.addGeometry`. */
  geometries: THREE.BufferGeometry[];
}

interface Pending {
  resolve: (out: CsgOutput) => void;
  reject: (err: Error) => void;
  onProgress: (label: string) => void;
}

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

function ensureWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./csg.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onWorkerError);
    return worker;
  } catch (err) {
    console.warn(
      "[csg] no se pudo crear el worker; se opera en el hilo principal:",
      err,
    );
    workerBroken = true;
    return null;
  }
}

function onWorkerError(ev: ErrorEvent) {
  // Un worker que peta deja las promesas colgadas: hay que recházalas o la UI se
  // queda con el «Cortando…» para siempre.
  const motivo = ev.message || "el worker de CSG ha fallado";
  console.warn(
    "[csg] worker caído; a partir de ahora, hilo principal:",
    motivo,
  );
  workerBroken = true;
  worker?.terminate();
  worker = null;
  for (const [, p] of pending) p.reject(new Error(motivo));
  pending.clear();
}

function onMessage(ev: MessageEvent<CsgResponse>) {
  const msg = ev.data;
  const p = pending.get(msg.id);
  if (!p) return;
  // Mensaje de progreso: no cierra la promesa, solo informa.
  if ("progress" in msg) {
    p.onProgress(msg.progress);
    return;
  }
  pending.delete(msg.id);
  if (!msg.ok) {
    p.reject(new Error(msg.error));
    return;
  }
  p.resolve({
    ...msg.result,
    geometries: msg.geometries.map((g: CsgGeometry) =>
      geometryFromBuffers(g.positions, g.index),
    ),
  });
}

// ---------------------------------------------------------------------------
// Camino sin worker: las mismas operaciones, en el hilo principal.
// ---------------------------------------------------------------------------

let mainModPromise: Promise<ManifoldModule> | null = null;
function mainManifold(): Promise<ManifoldModule> {
  if (!mainModPromise) {
    setWasmUrl(wasmUrl);
    mainModPromise = getManifoldModule();
  }
  return mainModPromise;
}

function dump(m: Manifold): THREE.BufferGeometry {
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
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

async function runOnMain(
  req: CsgRequest,
  onProgress: (label: string) => void,
): Promise<CsgOutput> {
  const mod = await mainManifold();
  onProgress("Preparando…");
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(req.positions, 3));
  geo.setIndex(new THREE.BufferAttribute(req.index, 1));
  const matrix = new THREE.Matrix4();

  const baked = bakedWorldGeometry(geo, matrix);
  const base = geometryToManifold(mod, baked);
  const volumeBefore = base.volume();
  const faces = req.faces ? new Set(req.faces) : new Set<number>();

  // `baseVolume` se sobrescribe en `merge`: el «antes» es la suma de todas las
  // piezas, no solo la primera (si no, `lostVolume` sale negativo).
  const out = (
    parts: Manifold[],
    area: number,
    kerf: number,
    baseVolume = volumeBefore,
  ): CsgOutput => ({
    geometries: parts.map(dump),
    volumes: parts.map((p) => p.volume()),
    area,
    lostVolume: baseVolume - parts.reduce((s, p) => s + p.volume(), 0),
    kerf,
    volumeBefore: baseVolume,
  });

  switch (req.op) {
    case "splitPlane": {
      onProgress("Cortando…");
      const n = req.normal ?? [0, 1, 0];
      const [plus, minus] = base.splitByPlane(n, req.offset ?? 0);
      if (plus.isEmpty() || minus.isEmpty()) {
        throw new Error(
          "El plano no atraviesa el modelo: ajusta el desplazamiento.",
        );
      }
      return out([plus, minus], 0, 0);
    }
    case "through": {
      onProgress("Midiendo la región…");
      const r = splitThroughSelection(
        base,
        geo,
        faces,
        matrix,
        req.clearance ?? 0,
      );
      return out(r.pieces, r.area, r.kerf);
    }
    case "plug": {
      onProgress("Midiendo la región…");
      const r = extractBySelection(
        mod,
        base,
        geo,
        faces,
        matrix,
        req.depth ?? 1,
        req.clearance ?? 0,
        req.wholeRegion,
      );
      return out([r.remainder, r.extracted], r.area, 0);
    }
    case "separate": {
      onProgress("Analizando sólidos…");
      // Orden estable de mayor a menor volumen, para que la lista de piezas
      // sea predecible.
      const parts = [...base.decompose()].sort(
        (a, b) => b.volume() - a.volume(),
      );
      return out(parts.length > 1 ? parts : [base], 0, 0);
    }
    case "joint": {
      onProgress("Tallando la hembra…");
      const depth = req.depth ?? 1;
      const c = Math.max(req.clearance ?? 0, 0);
      const pin = soupToManifold(
        mod,
        buildPinSoup(geo, faces, matrix, depth, depth).positions,
      );
      if (pin.isEmpty()) throw new Error("El macho generado está vacío.");
      const cutter = soupToManifold(
        mod,
        expandSoupForClearance(
          buildPinSoup(geo, faces, matrix, c, depth + c),
          c,
        ),
      );
      const pocket = base.subtract(cutter);
      if (pocket.isEmpty()) {
        throw new Error("El bolsillo vació la pieza: reduce el relieve.");
      }
      return out([pocket, pin], 0, 0);
    }
    case "merge": {
      onProgress("Combinando piezas…");
      const extra = (req.extra ?? []).map((part) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute(
          "position",
          new THREE.BufferAttribute(part.positions, 3),
        );
        g.setIndex(new THREE.BufferAttribute(part.index, 1));
        return geometryToManifold(
          mod,
          bakedWorldGeometry(g, new THREE.Matrix4()),
        );
      });
      const all = [base, ...extra];
      const total = all.reduce((s, p) => s + p.volume(), 0);
      const overlapping = all.some((p) => {
        try {
          return base.intersect(p).volume() > 1e-6;
        } catch {
          return true;
        }
      });
      if (!overlapping) return out(concatManifolds(mod, all), 0, 0, total);
      return out([all.reduce((acc, p) => acc.add(p))], 0, 0, total);
    }
  }
}

/** Concatena geometrías en una, sin booleanos (exacto si no se tocan). */
function concatManifolds(mod: ManifoldModule, parts: Manifold[]) {
  const geos = parts.map((p) => {
    const mesh = p.getMesh();
    const n = mesh.vertProperties.length / mesh.numProp;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = mesh.vertProperties[i * mesh.numProp];
      pos[i * 3 + 1] = mesh.vertProperties[i * mesh.numProp + 1];
      pos[i * 3 + 2] = mesh.vertProperties[i * mesh.numProp + 2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.triVerts), 1));
    return g;
  });
  let total = 0;
  for (const g of geos) total += g.index!.count;
  const positions = new Float32Array(total * 3);
  const index = new Uint32Array(total);
  let off = 0;
  for (const g of geos) {
    positions.set(g.attributes.position.array as ArrayLike<number>, off * 3);
    const gi = g.index!.array as ArrayLike<number>;
    for (let i = 0; i < gi.length; i++) index[i + off] = gi[i] + off;
    off += g.attributes.position.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  merged.computeVertexNormals();
  return [geometryToManifold(mod, merged)];
}

// ---------------------------------------------------------------------------

/**
 * Ejecuta una operación CSG. Usa el worker si está disponible y cae al hilo
 * principal si no.
 */
export function runCsg(
  req: Omit<CsgRequest, "id">,
  onProgress: (label: string) => void,
): Promise<CsgOutput> {
  const full: CsgRequest = { ...req, id: nextId++ };
  const w = ensureWorker();
  if (!w) return runOnMain(full, onProgress);

  return new Promise<CsgOutput>((resolve, reject) => {
    pending.set(full.id, { resolve, reject, onProgress });
    try {
      w.postMessage(full);
    } catch (err) {
      // No debería pasar (los buffers van como copia), pero si el worker
      // está en un estado raro mejor caer al hilo principal que colgarse.
      pending.delete(full.id);
      console.warn(
        "[csg] postMessage falló; se opera en el hilo principal:",
        err,
      );
      runOnMain(full, onProgress).then(resolve, reject);
    }
  });
}

/** Cierra el worker (tests, o liberar memoria). */
export function disposeCsg() {
  worker?.terminate();
  worker = null;
  pending.clear();
}

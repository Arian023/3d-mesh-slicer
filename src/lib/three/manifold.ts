// API de operaciones CSG sobre el motor (piezas, historial, nombres, colores).
//
// La geometría pesada NO se calcula aquí: se pide al worker de CSG
// (`csg-client.ts`), que corre en segundo plano. Ver `csg.worker.ts` para las
// cifras que justifican esa decisión: en un escaneo real de 300 000 caras,
// extraer un tapón tardaba 3902 ms en el hilo principal.
//
// Este módulo solo hace lo que el worker no puede hacer: leer las piezas del
// motor, escribir las nuevas y mantener el historial coherente.

import * as THREE from "three";
import type { ThreeEngine } from "./engine.js";
import { triangleCount } from "./engine.js";
import { geometryToBuffers } from "./csg-protocol.js";
import { runCsg } from "./csg-client.js";

export type PlaneAxis = "x" | "y" | "z";

/** Colores de acento para las piezas que no son la original. */
const ACCENT = ["#b3261e", "#006a6a", "#7d5260", "#386a20"];

/** Buffers de la pieza activa en coordenadas de mundo + caras seleccionadas. */
function sourceFor(engine: ThreeEngine, needFaces: boolean) {
  const mesh = engine.getActiveMesh();
  if (!mesh) throw new Error("No hay pieza activa.");
  const data = needFaces ? engine.selection.data(mesh) : null;
  if (needFaces && (!data || data.selected.size === 0)) {
    throw new Error(
      "Pinta primero la zona que quieres usar (pestaña Seleccionar).",
    );
  }
  // La geometría va con `matrixWorld` aplicado: el worker no sabe nada de la
  // escena y trabaja siempre en coordenadas de mundo.
  const world = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  const { positions, index } = geometryToBuffers(world);
  world.dispose();
  return {
    positions,
    index,
    faces: data ? Uint32Array.from(data.selected) : undefined,
  };
}

/** Nombre base sin extensión. */
function baseName(engine: ThreeEngine): string {
  const piece = engine.pieces.find((p) => p.id === engine.activePieceId);
  return piece?.name.replace(/\.(stl|3mf|obj)$/i, "") ?? "pieza";
}

/**
 * Sustituye la pieza activa por las geometrías dadas. La primera conserva
 * nombre y color; las demás se numeran y llevan un color de acento.
 */
async function replaceWith(
  engine: ThreeEngine,
  geometries: THREE.BufferGeometry[],
  names: string[],
): Promise<void> {
  const piece = engine.pieces.find((p) => p.id === engine.activePieceId);
  const color = piece?.color ?? "#6750a4";
  engine.removePiece(piece?.id ?? engine.activePieceId!);
  for (let i = 0; i < geometries.length; i++) {
    await engine.addGeometry(
      geometries[i],
      names[i] ?? baseName(engine),
      i === 0 ? color : ACCENT[(i - 1) % ACCENT.length],
    );
  }
  if (engine.pieces.length > 0) engine.setActivePiece(engine.pieces[0].id);
}

// ---------------------------------------------------------------------------
// Operaciones
// ---------------------------------------------------------------------------

export interface PlaneCutResult {
  nameA: string;
  nameB: string;
  trisA: number;
  trisB: number;
  volumes: [number, number];
}

/** Corta la pieza activa por un plano (eje + desplazamiento desde el centro). */
export async function splitActiveByPlane(
  engine: ThreeEngine,
  axis: PlaneAxis,
  offsetMm: number,
  onProgress: (label: string) => void,
): Promise<PlaneCutResult> {
  const src = engine.getActiveMesh();
  if (!src) throw new Error("No hay pieza activa para cortar.");
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  // El plano se define en el centro de la pieza, como antes.
  src.geometry.computeBoundingBox();
  const center = new THREE.Vector3();
  src.geometry.boundingBox!.getCenter(center).applyMatrix4(src.matrixWorld);
  const normal: [number, number, number] =
    axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1];
  const offset = center[axis] + offsetMm;

  const src2 = sourceFor(engine, false);
  const out = await runCsg(
    { op: "splitPlane", ...src2, normal, offset },
    onProgress,
  );

  const name = baseName(engine);
  await replaceWith(engine, out.geometries, [name, name]);
  const a = engine.pieces[0];
  const b = engine.pieces[1];
  void srcPiece;
  return {
    nameA: a?.name ?? "",
    nameB: b?.name ?? "",
    trisA: a ? triangleCount(a.mesh.geometry) : 0,
    trisB: b ? triangleCount(b.mesh.geometry) : 0,
    volumes: [out.volumes[0] ?? 0, out.volumes[1] ?? 0],
  };
}

export interface ThroughCutResult {
  names: string[];
  tris: number[];
  volumes: number[];
  area: number;
  kerf: number;
  lostVolume: number;
}

/** «Aplicar corte»: parte la pieza en dos mitades por la región pintada. */
export async function splitThrough(
  engine: ThreeEngine,
  clearance: number,
  onProgress: (label: string) => void,
): Promise<ThroughCutResult> {
  const src = sourceFor(engine, true);
  const out = await runCsg({ op: "through", ...src, clearance }, onProgress);

  const name = baseName(engine);
  const n = out.geometries.length;
  const names = out.geometries.map((_, i) =>
    i === 0 ? name : `${name} · ${i + 1}/${n}`,
  );
  await replaceWith(engine, out.geometries, names);

  return {
    names,
    tris: engine.pieces.map((p) => triangleCount(p.mesh.geometry)),
    volumes: out.volumes,
    area: out.area,
    kerf: out.kerf,
    lostVolume: out.lostVolume,
  };
}

export interface PlugResult {
  bodyName: string;
  plugName: string;
  trisBody: number;
  trisPlug: number;
  volumeBody: number;
  volumePlug: number;
  area: number;
}

/**
 * «Extraer pieza»: saca un tapón poco profundo de la región pintada.
 * `invertSide` decide cuál de los dos sólidos conserva nombre y color.
 */
export async function extractPlug(
  engine: ThreeEngine,
  depth: number,
  clearance: number,
  invertSide: boolean,
  onProgress: (label: string) => void,
): Promise<PlugResult> {
  if (depth <= 0) throw new Error("La profundidad debe ser mayor que 0.");
  const src = sourceFor(engine, true);
  // El worker devuelve [resto, tapón].
  const out = await runCsg(
    { op: "plug", ...src, depth, clearance },
    onProgress,
  );

  const name = baseName(engine);
  const bodyFirst = !invertSide;
  const geos = bodyFirst
    ? [out.geometries[0], out.geometries[1]]
    : [out.geometries[1], out.geometries[0]];
  const vols = bodyFirst
    ? [out.volumes[0], out.volumes[1]]
    : [out.volumes[1], out.volumes[0]];
  const names = bodyFirst
    ? [name, `${name} ▪ corte`]
    : [`${name} ▪ corte`, name];
  await replaceWith(engine, geos, names);

  return {
    bodyName: names[0],
    plugName: names[1],
    trisBody: triangleCount(geos[0]),
    trisPlug: triangleCount(geos[1]),
    volumeBody: vols[0] ?? 0,
    volumePlug: vols[1] ?? 0,
    area: out.area,
  };
}

export interface SeparateResult {
  count: number;
  names: string[];
  volumeBefore: number;
  volumeAfter: number;
}

/** Separa la pieza activa en sus sólidos topológicamente independientes. */
export async function separatePieces(
  engine: ThreeEngine,
  onProgress: (label: string) => void,
): Promise<SeparateResult> {
  const src = sourceFor(engine, false);
  const out = await runCsg({ op: "separate", ...src }, onProgress);
  if (out.geometries.length <= 1) {
    return {
      count: 1,
      names: [],
      volumeBefore: out.volumeBefore,
      volumeAfter: out.volumeBefore,
    };
  }

  const name = baseName(engine);
  const n = out.geometries.length;
  const names = out.geometries.map((_, i) => `${name} · ${i + 1}/${n}`);
  await replaceWith(engine, out.geometries, names);

  return {
    count: n,
    names,
    volumeBefore: out.volumeBefore,
    volumeAfter: out.volumes.reduce((a, b) => a + b, 0),
  };
}

export interface JointResult {
  pocketName: string;
  pinName: string;
}

/** Encastre macho-hembra: talla la hembra y genera el macho como pieza aparte. */
export async function createTenonJoint(
  engine: ThreeEngine,
  depth: number,
  clearance: number,
  onProgress: (label: string) => void,
): Promise<JointResult> {
  if (depth <= 0) throw new Error("El relieve debe ser mayor que 0.");
  const src = sourceFor(engine, true);
  // El worker devuelve [hembra, macho].
  const out = await runCsg(
    { op: "joint", ...src, depth, clearance },
    onProgress,
  );

  const name = baseName(engine);
  const names = [`${name} ◇ hembra`, `${name} ◆ macho`];
  await replaceWith(engine, out.geometries, names);

  return { pocketName: names[0], pinName: names[1] };
}

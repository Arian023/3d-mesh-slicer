// Adaptador de Manifold (paquete `manifold-3d`, WASM): arranque del módulo y
// API pública de operaciones CSG sobre el motor (corte por plano, encastre
// macho-hembra, separar piezas y «Aplicar corte» por región).
//
// La geometría pura vive en `manifold-core.ts`, sin WASM ni motor, para poder
// verificarla headless en Node. Aquí solo se carga el módulo y se opera sobre
// `ThreeEngine` (piezas, historial, coordenadas de mundo).

import * as THREE from "three";
import type { ThreeEngine } from "./engine.js";
import { triangleCount } from "./engine.js";
import {
  bakedWorldGeometry,
  buildPinSoup,
  expandSoupForClearance,
  extractBySelection,
  geometryToManifold,
  manifoldToGeometry,
  soupToManifold,
  splitThroughSelection,
} from "./manifold-core.js";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { getManifoldModule, setWasmUrl } from "manifold-3d/lib/wasm.js";

let wasmReady = false;
async function manifold() {
  if (!wasmReady) {
    setWasmUrl(wasmUrl);
    wasmReady = true;
  }
  return getManifoldModule();
}

export type PlaneAxis = "x" | "y" | "z";

/**
 * Corta la pieza activa por un plano (eje + offset relativo al centro).
 * Reemplaza la pieza original por dos piezas estancas. Devuelve nº de triángulos.
 */
export async function splitActiveByPlane(
  engine: ThreeEngine,
  axis: PlaneAxis,
  offsetMm: number,
  onProgress: (label: string) => void,
): Promise<{ nameA: string; nameB: string; trisA: number; trisB: number }> {
  const src = engine.getActiveMesh();
  if (!src) throw new Error("No hay pieza activa para cortar.");
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  onProgress("Cargando motor geométrico…");
  const mod = await manifold();
  // Ceder un frame para que la UI pinte el indicador de carga.
  await new Promise((r) => setTimeout(r, 30));

  onProgress("Convirtiendo malla…");
  await new Promise((r) => setTimeout(r, 10));
  const baked = bakedWorldGeometry(src);
  baked.computeBoundingBox();
  const center = new THREE.Vector3();
  baked.boundingBox!.getCenter(center);

  const normal: [number, number, number] =
    axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1];
  const originOffset = center[axis] + offsetMm;

  onProgress("Cortando (booleanos)…");
  await new Promise((r) => setTimeout(r, 10));
  const m = geometryToManifold(mod, baked);
  const [plus, minus] = m.splitByPlane(normal, originOffset);
  if (plus.isEmpty() || minus.isEmpty()) {
    throw new Error("El plano no atraviesa el modelo: ajusta el offset.");
  }

  onProgress("Reconstruyendo piezas…");
  await new Promise((r) => setTimeout(r, 10));
  const geoA = manifoldToGeometry(plus);
  const geoB = manifoldToGeometry(minus);

  const baseName = srcPiece?.name.replace(/\.(stl|3mf|obj)$/i, "") ?? "pieza";
  const colorA = srcPiece?.color ?? "#6750a4";
  const colorB = "#006a6a";

  engine.removePiece(srcPiece?.id ?? engine.activePieceId!);
  const pieceA = await engine.addGeometry(geoA, `${baseName} ▲+`, colorA);
  const pieceB = await engine.addGeometry(geoB, `${baseName} ▼−`, colorB);
  engine.setActivePiece(pieceA.id);

  return {
    nameA: pieceA.name,
    nameB: pieceB.name,
    trisA: triangleCount(geoA),
    trisB: triangleCount(geoB),
  };
}

// ---------------------------------------------------------------------------
// Fase 4: encastre macho-hembra (pin + bolsillo con holgura).
// ---------------------------------------------------------------------------

/**
 * Crea un encastre macho-hembra a partir de la selección pintada:
 * - Macho: pin simétrico (mitad dentro / mitad fuera, `depth` a cada lado).
 * - Hembra: bolsillo tallado en la pieza (huella expandida por `clearance`,
 *   profundidad `depth + clearance`), donde el macho encaja con holgura y
 *   deja la mitad superior como espiga para la pieza contraria.
 * Reemplaza la pieza original y añade el macho como pieza nueva.
 */
export async function createTenonJoint(
  engine: ThreeEngine,
  depth: number,
  clearance: number,
  onProgress: (label: string) => void,
): Promise<{ pocketName: string; pinName: string }> {
  const src = engine.getActiveMesh();
  if (!src) throw new Error("No hay pieza activa.");
  const data = engine.selection.data(src);
  if (!data || data.selected.size === 0) {
    throw new Error(
      "Pinta primero la zona del encastre (pincel, región o lazo).",
    );
  }
  if (depth <= 0) throw new Error("El relieve debe ser mayor que 0.");
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  onProgress("Cargando motor geométrico…");
  const mod = await manifold();
  await new Promise((r) => setTimeout(r, 30));

  onProgress("Construyendo macho…");
  await new Promise((r) => setTimeout(r, 10));
  const geo = src.geometry;
  const c = Math.max(clearance, 0);
  const pin = buildPinSoup(geo, data.selected, src.matrixWorld, depth, depth);
  const pinM = soupToManifold(mod, pin.positions);
  if (pinM.isEmpty()) throw new Error("El macho generado está vacío.");

  onProgress("Tallando hembra…");
  await new Promise((r) => setTimeout(r, 10));
  // El cortador sobresale un poco por arriba para abrir un borde limpio y
  // baja depth + holgura para dejar sitio al macho con juego en el fondo.
  const cutterSoup = buildPinSoup(
    geo,
    data.selected,
    src.matrixWorld,
    c,
    depth + c,
  );
  const cutter = soupToManifold(mod, expandSoupForClearance(cutterSoup, c));
  const baked = bakedWorldGeometry(src);
  const base = geometryToManifold(mod, baked);
  const pocket = base.subtract(cutter);
  if (pocket.isEmpty())
    throw new Error("El bolsillo vació la pieza: reduce el relieve.");

  onProgress("Reconstruyendo piezas…");
  await new Promise((r) => setTimeout(r, 10));
  const pocketGeo = manifoldToGeometry(pocket);
  const pinGeo = manifoldToGeometry(pinM);

  const baseName = srcPiece?.name.replace(/\.(stl|3mf|obj)$/i, "") ?? "pieza";
  const color = srcPiece?.color ?? "#6750a4";
  engine.removePiece(srcPiece?.id ?? engine.activePieceId!);
  const pocketPiece = await engine.addGeometry(
    pocketGeo,
    `${baseName} ◇ hembra`,
    color,
  );
  await engine.addGeometry(pinGeo, `${baseName} ◆ macho`, "#b3261e");
  engine.setActivePiece(pocketPiece.id);

  return { pocketName: pocketPiece.name, pinName: `${baseName} ◆ macho` };
}

// ---------------------------------------------------------------------------
// Fase 9: separar una malla en sus sólidos componentes (`decompose`).
// ---------------------------------------------------------------------------

export interface SeparateResult {
  /** Nº de sólidos encontrados. 1 = la pieza ya era un único sólido. */
  count: number;
  /** Nombres de las piezas creadas. */
  names: string[];
  /** Volumen total antes y después, para verificar que no se pierde material. */
  volumeBefore: number;
  volumeAfter: number;
}

/**
 * Separa la pieza activa en sus sólidos topológicamente independientes.
 *
 * Resuelve el caso de los flexis: cabeza, patas y cuerpo llegan como objetos
 * separados dentro de un único archivo, y Manifold los trata como un solo
 * sólido, así que los booleanos fallan. `decompose()` los devuelve sueltos.
 *
 * Conserva la transformación de mundo (los sólidos se calculan en coordenadas
 * de mundo y las piezas nuevas nacen con identidad, como el resto de
 * operaciones). No hace nada si la pieza ya es un único sólido.
 */
export async function separatePieces(
  engine: ThreeEngine,
  onProgress: (label: string) => void,
): Promise<SeparateResult> {
  const src = engine.getActiveMesh();
  if (!src) throw new Error("No hay pieza activa.");
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  onProgress("Cargando motor geométrico…");
  const mod = await manifold();
  await new Promise((r) => setTimeout(r, 30));

  onProgress("Analizando sólidos…");
  await new Promise((r) => setTimeout(r, 10));
  const baked = bakedWorldGeometry(src);
  const m = geometryToManifold(mod, baked);
  const volumeBefore = m.volume();

  const parts = m.decompose();
  if (parts.length <= 1) {
    return {
      count: 1,
      names: [],
      volumeBefore,
      volumeAfter: volumeBefore,
    };
  }

  onProgress(`Separando ${parts.length} sólidos…`);
  await new Promise((r) => setTimeout(r, 10));

  // Orden estable: de mayor a menor volumen, para que la lista de piezas sea
  // predecible (la cabeza suele ser la más grande, las patas las pequeñas).
  const ordered = [...parts].sort((a, b) => b.volume() - a.volume());

  const baseName = srcPiece?.name.replace(/\.(stl|3mf|obj)$/i, "") ?? "pieza";
  const color = srcPiece?.color ?? "#6750a4";
  engine.removePiece(srcPiece?.id ?? engine.activePieceId!);

  const names: string[] = [];
  let volumeAfter = 0;
  for (let i = 0; i < ordered.length; i++) {
    const vol = ordered[i].volume();
    volumeAfter += vol;
    const geo = manifoldToGeometry(ordered[i]);
    const name = `${baseName} · ${i + 1}/${ordered.length}`;
    await engine.addGeometry(geo, name, color);
    names.push(name);
  }
  if (names.length > 0) engine.setActivePiece(engine.pieces[0].id);

  return { count: ordered.length, names, volumeBefore, volumeAfter };
}

// ---------------------------------------------------------------------------
// Fase 10: «Aplicar corte» — la región seleccionada se extrae como pieza.
// ---------------------------------------------------------------------------

export interface SplitSelectionResult {
  /** Nombre de la pieza que conserva el cuerpo original. */
  bodyName: string;
  /** Nombre del trozo desprendido. */
  cutName: string;
  trisBody: number;
  trisCut: number;
  volumeBody: number;
  volumeCut: number;
  /** Área de la región en mm². */
  area: number;
}

/**
 * «Extraer pieza»: el material bajo la región pintada (`depth` mm) se
 * desprende como pieza independiente, movible con el gizmo, y el cuerpo se
 * queda con el hueco. `clearance` ensancha el hueco para que el trozo vuelva a
 * entrar con juego.
 *
 * Es lo adecuado para sacar un detalle pequeño que quieres imprimir de otro
 * color (unos ojos, una insignia). **No** parte la figura en dos: para eso está
 * `splitThrough`.
 *
 * `invertSide` decide cuál de los dos sólidos conserva el nombre y el color
 * originales. La geometría es la misma en ambos casos: solo cambia cuál se
 * queda como «la» pieza. (El vídeo de referencia nunca muestra el
 * conmutador activado, así que esta es una interpretación propia.)
 */
export async function extractPlug(
  engine: ThreeEngine,
  depth: number,
  clearance: number,
  invertSide: boolean,
  onProgress: (label: string) => void,
): Promise<SplitSelectionResult> {
  const src = engine.getActiveMesh();
  if (!src) throw new Error("No hay pieza activa.");
  const data = engine.selection.data(src);
  if (!data || data.selected.size === 0) {
    throw new Error("Pinta primero la zona que quieres cortar.");
  }
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  onProgress("Cargando motor geométrico…");
  const mod = await manifold();
  await new Promise((r) => setTimeout(r, 30));

  onProgress("Midiendo la región…");
  await new Promise((r) => setTimeout(r, 10));
  const base = geometryToManifold(mod, bakedWorldGeometry(src));
  const res = extractBySelection(
    mod,
    base,
    src.geometry,
    data.selected,
    src.matrixWorld,
    depth,
    clearance,
  );

  onProgress("Cortando (booleanos)…");
  await new Promise((r) => setTimeout(r, 10));
  const bodyGeo = manifoldToGeometry(res.remainder);
  const cutGeo = manifoldToGeometry(res.extracted);

  const baseName = srcPiece?.name.replace(/\.(stl|3mf|obj)$/i, "") ?? "pieza";
  const color = srcPiece?.color ?? "#6750a4";
  const bodyId = srcPiece?.id ?? engine.activePieceId!;
  // Los volúmenes ya están calculados: `addGeometry` cambia el id/color pero
  // no la geometría, así que siguen valiendo.
  const volumeBody = res.remainder.volume();
  const volumeCut = res.extracted.volume();

  engine.removePiece(bodyId);
  // `invertSide` solo decide qué sólido conserva nombre y color originales;
  // la geometría de los dos es la misma.
  const bodyFirst = !invertSide;
  const first = await engine.addGeometry(
    bodyFirst ? bodyGeo : cutGeo,
    bodyFirst ? baseName : `${baseName} ▪ corte`,
    bodyFirst ? color : "#b3261e",
  );
  const second = await engine.addGeometry(
    bodyFirst ? cutGeo : bodyGeo,
    bodyFirst ? `${baseName} ▪ corte` : baseName,
    bodyFirst ? "#b3261e" : color,
  );
  engine.setActivePiece(first.id);

  return {
    bodyName: bodyFirst ? first.name : second.name,
    cutName: bodyFirst ? second.name : first.name,
    trisBody: triangleCount(bodyGeo),
    trisCut: triangleCount(cutGeo),
    volumeBody,
    volumeCut,
    area: res.area,
  };
}

// ---------------------------------------------------------------------------
// «Aplicar corte» completo: la región pintada parte la pieza en dos mitades.
// ---------------------------------------------------------------------------

export interface ThroughCutPiece {
  name: string;
  tris: number;
  volume: number;
}

export interface ThroughCutReport {
  pieces: ThroughCutPiece[];
  /** Área de la región que define el corte (mm²). */
  area: number;
  /** Holgura aplicada entre las dos mitades (mm). */
  clearance: number;
  /** Material perdido en el corte, que no se puede imprimir. */
  lostVolume: number;
  /** Volumen de la pieza antes del corte. */
  volumeBefore: number;
}

/**
 * «Aplicar corte» completo: la zona pintada define **dónde** se parte la
 * pieza y el corte la atraviesa entera, dejando dos mitades que encajan.
 *
 * Es la operación para figuras que no caben en la cama de la impresora, y la
 * que se esperaba al pintar una franja: no deja un tapón, divide.
 *
 * `clearance` es el juego entre las mitades. Ojo: también es material que se
 * pierde al cortar, así que la suma de las dos mitades siempre será algo menor
 * que el original. Se informa de la pérdida en vez de esconderla.
 */
export async function splitThrough(
  engine: ThreeEngine,
  clearance: number,
  onProgress: (label: string) => void,
): Promise<ThroughCutReport> {
  const src = engine.getActiveMesh();
  if (!src) throw new Error("No hay pieza activa.");
  const data = engine.selection.data(src);
  if (!data || data.selected.size === 0) {
    throw new Error(
      "Pinta primero la franja por la que quieres partir la pieza.",
    );
  }
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  onProgress("Cargando motor geométrico…");
  const mod = await manifold();
  await new Promise((r) => setTimeout(r, 30));

  onProgress("Midiendo la región…");
  await new Promise((r) => setTimeout(r, 10));
  const base = geometryToManifold(mod, bakedWorldGeometry(src));
  const res = splitThroughSelection(
    mod,
    base,
    src.geometry,
    data.selected,
    src.matrixWorld,
    clearance,
  );

  onProgress("Cortando (booleanos)…");
  await new Promise((r) => setTimeout(r, 10));

  const baseName = srcPiece?.name.replace(/\.(stl|3mf|obj)$/i, "") ?? "pieza";
  const color = srcPiece?.color ?? "#6750a4";
  const volumeBefore = base.volume();

  const out: ThroughCutPiece[] = [];
  // La primera mitad conserva nombre y color; las siguientes se numeran, y las
  // que no son la primera usan un color de acento para distinguirlas de un
  // vistazo.
  const accent = ["#b3261e", "#006a6a", "#7d5260", "#386a20"];
  for (let i = 0; i < res.pieces.length; i++) {
    const geo = manifoldToGeometry(res.pieces[i]);
    const name =
      i === 0 ? baseName : `${baseName} · ${i + 1}/${res.pieces.length}`;
    const c = i === 0 ? color : accent[(i - 1) % accent.length];
    await engine.addGeometry(geo, name, c);
    out.push({
      name,
      tris: triangleCount(geo),
      volume: res.pieces[i].volume(),
    });
  }

  // Ahora sí se puede quitar la original: todas las mitades ya están creadas.
  engine.removePiece(srcPiece?.id ?? engine.activePieceId!);
  if (out.length > 0) engine.setActivePiece(engine.pieces[0].id);

  return {
    pieces: out,
    area: res.area,
    clearance: res.kerf,
    lostVolume: res.lostVolume,
    volumeBefore,
  };
}

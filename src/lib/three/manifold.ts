// Fase 3: adaptador @manifold3d (paquete `manifold-3d`, WASM) y corte por plano.
// Convierte BufferGeometry <-> Manifold, ejecuta splitByPlane y reconstruye
// piezas Three.js estancas (watertight) con la cara de corte rellenada.

import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { ManifoldToplevel } from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { getManifoldModule, setWasmUrl } from "manifold-3d/lib/wasm.js";
import type { ThreeEngine } from "./engine.js";
import { triangleCount } from "./engine.js";

let wasmReady = false;
async function manifold(): Promise<ManifoldToplevel> {
  if (!wasmReady) {
    setWasmUrl(wasmUrl);
    wasmReady = true;
  }
  return getManifoldModule();
}

export type PlaneAxis = "x" | "y" | "z";

/** Geometría con la transformación de mundo aplicada (corte en coords. mundo). */
function bakedWorldGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  // Fusión puramente posicional (sin normal/uv) + soldadura manifold.
  nonIndexed.deleteAttribute("normal");
  nonIndexed.deleteAttribute("uv");
  nonIndexed.deleteAttribute("color");
  const indexed = mergeVertices(nonIndexed, 1e-4);
  indexed.computeVertexNormals();
  return indexed;
}

function geometryToManifold(
  mod: ManifoldToplevel,
  geo: THREE.BufferGeometry,
): InstanceType<ManifoldToplevel["Manifold"]> {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const vertProperties = new Float32Array(pos.array as ArrayLike<number>);
  let triVerts: Uint32Array;
  if (geo.index) {
    triVerts = new Uint32Array(geo.index.array as ArrayLike<number>);
  } else {
    const n = pos.count;
    triVerts = new Uint32Array(n);
    for (let i = 0; i < n; i++) triVerts[i] = i;
  }
  const mesh = new mod.Mesh({ numProp: 3, vertProperties, triVerts });
  // Soldadura best-effort de aristas abiertas dentro de la tolerancia.
  mesh.merge();
  let m: InstanceType<ManifoldToplevel["Manifold"]>;
  try {
    m = mod.Manifold.ofMesh(mesh);
  } catch {
    throw new Error(
      "La malla no es estanca (non-manifold). Prueba con otro modelo.",
    );
  }
  if (m.status() !== "NoError") {
    throw new Error(
      `La malla no es válida (${m.status()}). Prueba con otro modelo.`,
    );
  }
  return m;
}

function manifoldToGeometry(m: {
  getMesh: () => {
    vertProperties: Float32Array;
    triVerts: Uint32Array;
    numProp: number;
  };
}): THREE.BufferGeometry {
  const out = m.getMesh();
  const count = out.vertProperties.length / out.numProp;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = out.vertProperties[i * out.numProp];
    positions[i * 3 + 1] = out.vertProperties[i * out.numProp + 1];
    positions[i * 3 + 2] = out.vertProperties[i * out.numProp + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(out.triVerts), 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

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

interface PinSoup {
  positions: Float32Array;
  centroid: THREE.Vector3;
  normal: THREE.Vector3;
}

/**
 * Construye un sólido "pin" extruyendo las caras seleccionadas a lo largo de
 * su normal media: tapa inferior a -depthIn (invertida) + tapa superior a
 * +depthOut + paredes laterales en las aristas de borde. Coordenadas de mundo.
 */
function buildPinSoup(
  geo: THREE.BufferGeometry,
  faces: Set<number>,
  matrix: THREE.Matrix4,
  depthOut: number,
  depthIn: number,
): PinSoup {
  const index = geo.index;
  if (!index) throw new Error("La geometría no está indexada.");
  const pos = geo.attributes.position as THREE.BufferAttribute;

  const AB = new THREE.Vector3(),
    AC = new THREE.Vector3(),
    N = new THREE.Vector3();
  const avgN = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  let areaTotal = 0;

  const w = (i: number, out: THREE.Vector3) =>
    out.fromBufferAttribute(pos, i).applyMatrix4(matrix);

  // Primera pasada: normal media (ponderada por área) y centroide.
  const tris: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [];
  for (const f of faces) {
    const a = w(index.getX(f * 3), new THREE.Vector3());
    const b = w(index.getX(f * 3 + 1), new THREE.Vector3());
    const c = w(index.getX(f * 3 + 2), new THREE.Vector3());
    tris.push([a, b, c]);
    AB.subVectors(b, a);
    AC.subVectors(c, a);
    N.crossVectors(AB, AC);
    const area = N.length() / 2;
    if (area > 1e-12) {
      N.divideScalar(N.length());
      avgN.addScaledVector(N, area);
      centroid
        .addScaledVector(a, area)
        .addScaledVector(b, area)
        .addScaledVector(c, area);
      areaTotal += area * 3;
    }
  }
  if (avgN.lengthSq() < 1e-20)
    throw new Error("La selección no define una superficie válida.");
  avgN.normalize();
  centroid.divideScalar(Math.max(areaTotal, 1e-12));

  // Aristas dirigidas de la selección para detectar el borde.
  const edgeCount = new Map<string, number>();
  const key = (u: number, v: number) => `${Math.min(u, v)}_${Math.max(u, v)}`;
  const faceVerts: Array<[number, number, number]> = [];
  for (const f of faces) {
    const vs: [number, number, number] = [
      index.getX(f * 3),
      index.getX(f * 3 + 1),
      index.getX(f * 3 + 2),
    ];
    faceVerts.push(vs);
    for (const [u, v] of [
      [vs[0], vs[1]],
      [vs[1], vs[2]],
      [vs[2], vs[0]],
    ] as Array<[number, number]>) {
      const k = key(u, v);
      edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
    }
  }

  const out: number[] = [];
  const push = (p: THREE.Vector3) => out.push(p.x, p.y, p.z);
  const top = new THREE.Vector3();
  const bottom = new THREE.Vector3();

  // Tapas: inferior en -depthIn (invertida, normal -n), superior en +depthOut.
  for (const [a, b, c] of tris) {
    bottom.copy(avgN).multiplyScalar(-depthIn);
    push(a.clone().add(bottom));
    push(c.clone().add(bottom));
    push(b.clone().add(bottom));
    top.copy(avgN).multiplyScalar(depthOut);
    push(a.clone().add(top));
    push(b.clone().add(top));
    push(c.clone().add(top));
  }

  // Paredes en aristas de borde (las que pertenecen a una sola cara).
  const pa = new THREE.Vector3(),
    pb = new THREE.Vector3();
  for (const [ai, bi, ci] of faceVerts) {
    const loop: Array<[number, number]> = [
      [ai, bi],
      [bi, ci],
      [ci, ai],
    ];
    for (const [u, v] of loop) {
      if ((edgeCount.get(key(u, v)) ?? 0) !== 1) continue;
      w(u, pa);
      w(v, pb);
      const ua = pa.clone().addScaledVector(avgN, -depthIn);
      const va = pb.clone().addScaledVector(avgN, -depthIn);
      const ub = pa.clone().addScaledVector(avgN, depthOut);
      const vb = pb.clone().addScaledVector(avgN, depthOut);
      push(ua);
      push(va);
      push(vb);
      push(ua);
      push(vb);
      push(ub);
    }
  }

  return { positions: new Float32Array(out), centroid, normal: avgN };
}

/** Expande el pin radialmente (en su plano) para labrar la holgura. */
function expandSoupForClearance(
  soup: PinSoup,
  clearance: number,
): Float32Array {
  if (clearance <= 0) return soup.positions;
  const { positions, centroid, normal } = soup;
  const out = new Float32Array(positions);
  const v = new THREE.Vector3(),
    radial = new THREE.Vector3();
  for (let i = 0; i < out.length; i += 3) {
    v.set(
      out[i] - centroid.x,
      out[i + 1] - centroid.y,
      out[i + 2] - centroid.z,
    );
    const along = v.dot(normal);
    radial.copy(v).addScaledVector(normal, -along);
    const rl = radial.length();
    if (rl > 1e-12) {
      radial.divideScalar(rl);
      out[i] += radial.x * clearance;
      out[i + 1] += radial.y * clearance;
      out[i + 2] += radial.z * clearance;
    }
    void along;
  }
  return out;
}

function soupToManifold(
  mod: ManifoldToplevel,
  soup: Float32Array,
): InstanceType<ManifoldToplevel["Manifold"]> {
  const n = soup.length / 3;
  const triVerts = new Uint32Array(n);
  for (let i = 0; i < n; i++) triVerts[i] = i;
  const mesh = new mod.Mesh({
    numProp: 3,
    vertProperties: new Float32Array(soup),
    triVerts,
  });
  mesh.merge();
  try {
    return mod.Manifold.ofMesh(mesh);
  } catch {
    throw new Error(
      "El encastre no forma un sólido válido. Prueba con otra selección.",
    );
  }
}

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
  /** Nombres de las piezas creadas (la original se llama igual que la base). */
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

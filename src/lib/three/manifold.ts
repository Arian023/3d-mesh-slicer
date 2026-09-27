// Fase 3: adaptador @manifold3d (paquete `manifold-3d`, WASM) y corte por plano.
// Convierte BufferGeometry <-> Manifold, ejecuta splitByPlane y reconstruye
// piezas Three.js estancas (watertight) con la cara de corte rellenada.

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { getManifoldModule, setWasmUrl } from 'manifold-3d/lib/wasm.js';
import type { ThreeEngine } from './engine.js';

let wasmReady = false;
async function manifold(): Promise<ManifoldToplevel> {
  if (!wasmReady) {
    setWasmUrl(wasmUrl);
    wasmReady = true;
  }
  return getManifoldModule();
}

export type PlaneAxis = 'x' | 'y' | 'z';

/** Geometría con la transformación de mundo aplicada (corte en coords. mundo). */
function bakedWorldGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  // Fusión puramente posicional (sin normal/uv) + soldadura manifold.
  nonIndexed.deleteAttribute('normal');
  nonIndexed.deleteAttribute('uv');
  nonIndexed.deleteAttribute('color');
  const indexed = mergeVertices(nonIndexed, 1e-4);
  indexed.computeVertexNormals();
  return indexed;
}

function geometryToManifold(
  mod: ManifoldToplevel,
  geo: THREE.BufferGeometry,
): InstanceType<ManifoldToplevel['Manifold']> {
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
  let m: InstanceType<ManifoldToplevel['Manifold']>;
  try {
    m = mod.Manifold.ofMesh(mesh);
  } catch {
    throw new Error('La malla no es estanca (non-manifold). Prueba con otro modelo.');
  }
  if (m.status() !== 'NoError') {
    throw new Error(`La malla no es válida (${m.status()}). Prueba con otro modelo.`);
  }
  return m;
}

function manifoldToGeometry(
  m: { getMesh: () => { vertProperties: Float32Array; triVerts: Uint32Array; numProp: number } },
): THREE.BufferGeometry {
  const out = m.getMesh();
  const count = out.vertProperties.length / out.numProp;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = out.vertProperties[i * out.numProp];
    positions[i * 3 + 1] = out.vertProperties[i * out.numProp + 1];
    positions[i * 3 + 2] = out.vertProperties[i * out.numProp + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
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
  if (!src) throw new Error('No hay pieza activa para cortar.');
  const srcPiece = engine.pieces.find((p) => p.id === engine.activePieceId);

  onProgress('Cargando motor geométrico…');
  const mod = await manifold();
  // Ceder un frame para que la UI pinte el indicador de carga.
  await new Promise((r) => setTimeout(r, 30));

  onProgress('Convirtiendo malla…');
  await new Promise((r) => setTimeout(r, 10));
  const baked = bakedWorldGeometry(src);
  baked.computeBoundingBox();
  const center = new THREE.Vector3();
  baked.boundingBox!.getCenter(center);

  const normal: [number, number, number] =
    axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
  const originOffset = center[axis] + offsetMm;

  onProgress('Cortando (booleanos)…');
  await new Promise((r) => setTimeout(r, 10));
  const m = geometryToManifold(mod, baked);
  const [plus, minus] = m.splitByPlane(normal, originOffset);
  if (plus.isEmpty() || minus.isEmpty()) {
    throw new Error('El plano no atraviesa el modelo: ajusta el offset.');
  }

  onProgress('Reconstruyendo piezas…');
  await new Promise((r) => setTimeout(r, 10));
  const geoA = manifoldToGeometry(plus);
  const geoB = manifoldToGeometry(minus);

  const baseName = srcPiece?.name.replace(/\.stl$/i, '') ?? 'pieza';
  const colorA = srcPiece?.color ?? '#6750a4';
  const colorB = '#006a6a';

  engine.removePiece(srcPiece?.id ?? engine.activePieceId!);
  const pieceA = await engine.addGeometry(geoA, `${baseName} ▲+`, colorA);
  const pieceB = await engine.addGeometry(geoB, `${baseName} ▼−`, colorB);
  engine.setActivePiece(pieceA.id);

  return {
    nameA: pieceA.name,
    nameB: pieceB.name,
    trisA: Math.round(geoA.attributes.position.count / 3),
    trisB: Math.round(geoB.attributes.position.count / 3),
  };
}

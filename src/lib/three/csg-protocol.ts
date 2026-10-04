// Contrato entre la interfaz y el worker de CSG.
//
// Se separa en su propio fichero porque lo consumen los dos lados (el hilo
// principal y el worker) y así no hay forma de que se desincronicen.
//
// Las geometrías viajan como `ArrayBuffer`s **transferibles**, no como objetos
// three: clonar 300k caras por `structuredClone` cuesta más que el propio
// booleano. Se mandan `positions` + `index` y el worker reconstruye la
// `BufferGeometry`.

import * as THREE from "three";

export type CsgOp =
  "splitPlane" | "through" | "plug" | "separate" | "joint" | "merge";

export interface CsgRequest {
  id: number;
  op: CsgOp;
  /** Posiciones en coordenadas de mundo (float32, 3 por vértice). */
  positions: Float32Array;
  /** Índices (uint32). */
  index: Uint32Array;
  /** Caras seleccionadas, como índices de triángulo (uint32). */
  faces?: Uint32Array;
  /** Piezas adicionales, para `merge`. */
  extra?: CsgGeometry[];
  /** Eje y desplazamiento del corte por plano. */
  normal?: [number, number, number];
  offset?: number;
  depth?: number;
  /** Cierra los bordes de la superficie pintada, sin depender de la cámara. */
  wholeRegion?: boolean;
  clearance?: number;
}

export interface CsgGeometry {
  positions: Float32Array;
  index: Uint32Array;
}

export interface CsgResult {
  /** Volumen de cada pieza, en el mismo orden que `geometries`. */
  volumes: number[];
  /** Área de la región usada, en mm². */
  area: number;
  /** Material que se pierde al cortar, en mm³. */
  lostVolume: number;
  /** Grosor del corte, si la operación lo tiene (mm). */
  kerf: number;
  /** Volumen de la pieza antes de operar (mm³). */
  volumeBefore: number;
}

/** Mensaje de progreso: el worker va contando pasos durante una operación. */
export interface CsgProgress {
  id: number;
  ok: true;
  progress: string;
}

export type CsgResponse =
  | {
      id: number;
      ok: true;
      geometries: CsgGeometry[];
      result: CsgResult;
    }
  | CsgProgress
  | { id: number; ok: false; error: string };

/** Reconstruye una `BufferGeometry` indexada a partir de buffers planos. */
export function geometryFromBuffers(
  positions: Float32Array,
  index: Uint32Array,
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** Aplana una `BufferGeometry` indexada a los buffers que viajan al worker. */
export function geometryToBuffers(geo: THREE.BufferGeometry): {
  positions: Float32Array;
  index: Uint32Array;
} {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  return {
    // `slice()` copia: si se transfiere el buffer original se queda sin datos
    // la malla de la escena, que hay que conservar para el historial.
    positions: new Float32Array(pos.array as ArrayLike<number>),
    index: geo.index
      ? new Uint32Array(geo.index.array as ArrayLike<number>)
      : Uint32Array.from({ length: pos.count }, (_, i) => i),
  };
}

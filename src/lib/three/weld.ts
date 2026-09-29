// Soldadura de vértices: el paso obligatorio de TODA malla que entra en la app.
//
// Existe como función única y no como copia en cada loader porque es la regla
// más fácil de romper del proyecto y la más cara cuando se rompe en silencio:
// `mergeVertices` solo fusiona vértices cuyos **atributos coincidan**, y como
// `STLLoader` (y `OBJLoader`) devuelven geometría no indexada con normal y uv
// por cara, un archivo tal cual **nunca** suelda. Sin soldar, la adyacencia por
// aristas queda vacía (Región/Crear/Suavizar/Rellenar quedan inertes) y los
// booleanos de Manifold rechazan la malla por no ser estanca.
//
// El orden importa y está cubierto por `weld.test.ts`:
//   1. pasar a no indexada (o dejarlo si ya lo está),
//   2. borrar `normal`, `uv` y `color` para que la comparación sea posicional,
//   3. `mergeVertices` con tolerancia 1e-4,
//   4. recalcular normales.

import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

/** Tolerancia de soldadura en unidades de mundo (mm). 1e-4 es lo que usa la app. */
export const WELD_TOLERANCE = 1e-4;

export interface WeldOptions {
  /**
   * Recalcular las normales tras soldar. Por defecto sí, porque una malla
   * indexada necesita normales promediadas en los vértices compartidos; sin
   * ellas el sombreado sale plano.
   */
  computeNormals?: boolean;
}

/**
 * Devuelve una geometría **indexada y soldada**, fusionando por posición.
 *
 * La geometría de entrada NO se modifica ni se destruye: se trabaja sobre una
 * copia, así que el llamante sigue pudiendo disponer de la original (el
 * historial, por ejemplo, guarda los buffers de la malla sin soldar).
 */
export function weldGeometry(
  geometry: THREE.BufferGeometry,
  options: WeldOptions = {},
): THREE.BufferGeometry {
  const { computeNormals = true } = options;
  const baked = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  // Fusión puramente posicional: sin normal/uv/color la comparación de
  // `mergeVertices` se reduce a la posición.
  baked.deleteAttribute("normal");
  baked.deleteAttribute("uv");
  baked.deleteAttribute("color");
  const welded = mergeVertices(baked, WELD_TOLERANCE);
  if (computeNormals) welded.computeVertexNormals();
  return welded;
}

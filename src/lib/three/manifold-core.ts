// Geometría pura para las operaciones CSG: conversión three <-> Manifold,
// construcción de sólidos extruidos desde caras seleccionadas y expansión
// radial para la holgura.
//
// Separado de `manifold.ts` a propósito: aquí NO se carga el WASM ni se toca
// el `engine`, así que este módulo se puede importar y verificar headless en
// Node (`scripts/verify-*.mjs`). `manifold.ts` aporta el arranque del WASM y
// la API pública que opera sobre el motor.

import * as THREE from "three";
import type { ManifoldToplevel } from "manifold-3d";
import { weldGeometry } from "./weld.js";
import { closeSelectedSurface } from "./selection-solid.js";

/** Cualquier instancia de Manifold (evita repetir el tipo gigante). */
export type Manifold = InstanceType<ManifoldToplevel["Manifold"]>;
export type ManifoldModule = ManifoldToplevel;

/**
 * Geometría con la transformación aplicada, soldada y con normales (operar en
 * coordenadas de mundo).
 *
 * Recibe geometría y matriz, **no** un `THREE.Mesh`: en el worker no hay
 * escena, y fingir un mesh sin `matrixWorld` reventaba con «Cannot read
 * properties of undefined (reading 'elements')» dentro de `applyMatrix4`.
 */
export function bakedWorldGeometry(
  geometry: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
): THREE.BufferGeometry {
  // La transformación se aplica ANTES de soldar: si se soldara primero, dos
  // vértices que colapsan al moverse quedarían duplicados para siempre.
  const geo = geometry.clone().applyMatrix4(matrix);
  return weldGeometry(geo);
}

export function geometryToManifold(
  mod: ManifoldModule,
  geo: THREE.BufferGeometry,
): Manifold {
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
  let m: Manifold;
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

export function manifoldToGeometry(m: Manifold): THREE.BufferGeometry {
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

export interface PinSoup {
  positions: Float32Array;
  centroid: THREE.Vector3;
  normal: THREE.Vector3;
  /** Área de la superficie proyectada (suma de áreas de las caras). */
  area: number;
}

/**
 * Construye un sólido "pin" extruyendo las caras seleccionadas a lo largo de
 * su normal media: tapa inferior a -depthIn (invertida) + tapa superior a
 * +depthOut + paredes laterales en las aristas de borde. Coordenadas de mundo.
 *
 * `depthOut` es el pequeño *sobresaliente* exterior que hace que el corte del
 * booleano salga limpio en lugar de dejar caras coplanares; `depthIn` es la
 * profundidad real dentro del material.
 */
export function buildPinSoup(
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
  if (avgN.lengthSq() < 1e-20) {
    // Sale aquí cuando la selección cubre una superficie cerrada (una esfera
    // entera) o es tan irregular que las normales se cancelan: no hay una
    // dirección de extrusión definida.
    throw new Error(
      "La selección no define una dirección de corte (cubre toda la superficie o es demasiado irregular). Pinta una zona más pequeña.",
    );
  }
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

  // Tapas: inferior en -depthIn (invertida, normal -n), superior a +depthOut.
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

  return {
    positions: new Float32Array(out),
    centroid,
    normal: avgN,
    area: areaTotal / 3,
  };
}

/** Expande el sólido radialmente (en su plano) para labrar la holgura. */
export function expandSoupForClearance(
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

export function soupToManifold(
  mod: ManifoldModule,
  soup: Float32Array,
  errorMessage = "El encastre no forma un sólido válido. Prueba con otra selección.",
): Manifold {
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
    throw new Error(errorMessage);
  }
}

// ---------------------------------------------------------------------------
// Fase 10: operaciones de corte por región.
// ---------------------------------------------------------------------------

/** Sobresaliente exterior del cortador, relativo al tamaño del modelo. */
function overshoot(diagonal: number): number {
  return Math.max(1e-3, diagonal * 1e-4);
}

export interface ExtractResult {
  /** La pieza que se desprende: material bajo la región, tamaño exacto. */
  extracted: Manifold;
  /** La pieza original menos lo extraído. */
  remainder: Manifold;
  /** Área de la superficie seleccionada (mm²). */
  area: number;
  /** Volumen nominal del tapón (área × profundidad), o real a todo espesor. */
  expectedVolume: number;
}

/**
 * «Extraer pieza»: la región pintada se extrae como pieza independiente, con
 * `depth` de material bajo la superficie. El resto de la pieza se queda con un
 * hueco ligeramente mayor (`clearance`) para que la pieza extraída vuelva a
 * entrar con juego.
 *
 * Detalle geométrico: el cortador sobresale `overshoot()` hacia fuera para que
 * el booleano no encuentre caras coplanares con la superficie seleccionada
 * (fuente clásica de fallos en CSG), y la pieza extraída se construye **sin**
 * holgura e intersectada con la base para no fabricar material. `wholeRegion`
 * cierra los bordes de la superficie pintada, sin dirección de cámara.
 */
export function extractBySelection(
  mod: ManifoldModule,
  base: Manifold,
  geo: THREE.BufferGeometry,
  faces: Set<number>,
  matrix: THREE.Matrix4,
  depth: number,
  clearance: number,
  wholeRegion = false,
): ExtractResult {
  if (wholeRegion) {
    return extractClosedSelection(mod, base, geo, faces, matrix, clearance);
  }
  if (depth <= 0) throw new Error("La profundidad debe ser mayor que 0.");
  const c = Math.max(clearance, 0);

  bbox.setFromBufferAttribute(geo.attributes.position as THREE.BufferAttribute);
  bbox.applyMatrix4(matrix);
  const eps = overshoot(bbox.getSize(sizeTmp).length());

  // Son DOS construcciones distintas y no se pueden reutilizar:
  // - La pieza extraída mide exactamente `depth` y no lleva holgura: es la
  //   que se lleva el usuario y tiene que volver a entrar en su hueco.
  // - El cortador sobresale `eps` hacia fuera (para que el booleano no
  //   encuentre caras coplanares) y baja `depth + c`, además de expandirse
  //   radialmente `c`, para dejar juego al encajar.
  // Usar la misma para las dos hacía que la pieza extraída midiera
  // `depth + c + eps` y creciera con la holgura.
  const exact = buildPinSoup(geo, faces, matrix, 0, depth);
  const exactSolid = soupToManifold(
    mod,
    exact.positions,
    "La región seleccionada no forma un sólido válido.",
  );
  const extracted = base.intersect(exactSolid);
  exactSolid.delete();
  if (extracted.isEmpty()) {
    throw new Error(
      "La región seleccionada está vacía: pinta algo antes de cortar.",
    );
  }

  const cutterSoup = buildPinSoup(geo, faces, matrix, eps, depth + c);
  const cutter = soupToManifold(
    mod,
    expandSoupForClearance(cutterSoup, c),
    "No se pudo construir el cortador del corte.",
  );

  const remainder = c === 0 ? base.subtract(extracted) : base.subtract(cutter);
  cutter.delete();
  if (remainder.isEmpty()) {
    throw new Error("El corte vació la pieza: reduce la profundidad.");
  }

  return {
    extracted,
    remainder,
    area: exact.area,
    expectedVolume: exact.area * depth,
  };
}

/** Desprende la piel seleccionada cerrando solo sus uniones con el resto. */
function extractClosedSelection(
  mod: ManifoldModule,
  base: Manifold,
  geo: THREE.BufferGeometry,
  faces: Set<number>,
  matrix: THREE.Matrix4,
  clearance: number,
): ExtractResult {
  const closed = closeSelectedSurface(geo, faces, matrix);
  const cutters: Manifold[] = [];
  let extracted: Manifold | undefined;
  let remainder: Manifold | undefined;
  let completed = false;
  try {
    const solid = geometryToManifold(mod, closed.geometry);
    extracted = base.intersect(solid);
    solid.delete();
    if (clearance > 0) {
      closed.geometry.computeBoundingBox();
      const eps = overshoot(
        closed.geometry.boundingBox!.getSize(new THREE.Vector3()).length(),
      );
      for (const cap of closed.capFaces) {
        // Solo la unión con el resto necesita juego. No engordar toda la piel
        // seleccionada ni proyectar un cortador a través de otras superficies.
        const soup = buildPinSoup(
          closed.caps,
          cap,
          new THREE.Matrix4(),
          clearance,
          eps,
        );
        cutters.push(
          soupToManifold(mod, expandSoupForClearance(soup, clearance)),
        );
      }
    }
    const cutter = mod.Manifold.union([extracted, ...cutters]);
    remainder = base.subtract(cutter);
    cutter.delete();
    if (extracted.isEmpty() || remainder.isEmpty()) {
      throw new Error("La selección debe extraer solo una parte de la pieza.");
    }
    if (extracted.status() !== "NoError" || remainder.status() !== "NoError")
      throw new Error(
        "No se pudo cerrar la región. Limpia o rellena los bordes de la selección.",
      );
    completed = true;
    return {
      extracted,
      remainder,
      area: closed.area,
      expectedVolume: closed.volume,
    };
  } finally {
    closed.geometry.dispose();
    closed.caps.dispose();
    for (const cutter of cutters) cutter.delete();
    if (!completed) {
      extracted?.delete();
      remainder?.delete();
    }
  }
}

const bbox = new THREE.Box3();
const sizeTmp = new THREE.Vector3();

// ---------------------------------------------------------------------------
// «Aplicar corte» = CORTE COMPLETO: la región define el plano y la pieza se
// parte en dos. Es la operación que hace falta para imprimir figuras grandes.
// ---------------------------------------------------------------------------

export interface CutPlane {
  /** Punto de la región (centroide ponderado por área), en coords. mundo. */
  centroid: THREE.Vector3;
  /** Normal media de la región, en coords. mundo. */
  normal: THREE.Vector3;
  /** Área proyectada de la región (mm²). */
  area: number;
}

/**
 * Ajusta un plano a la región seleccionada: su centroide y su normal media
 * ponderada por área. Es lo que define «dónde» corta «Aplicar corte», y está
 * separado para que el preview pueda dibujar el plano **sin** hacer el
 * booleano (que en un modelo real tarda segundos).
 *
 * Lanza si la selección es degenerada, típicamente porque cubre una
 * superficie cerrada (una esfera entera anula la normal).
 */
export function fitPlaneToFaces(
  geo: THREE.BufferGeometry,
  faces: Set<number>,
  matrix: THREE.Matrix4,
): CutPlane {
  // `buildPinSoup` con profundidad 0 ya calcula justo esto: centroide, normal
  // y área. Reutilizarlo evita dos implementaciones de la misma fórmula.
  const probe = buildPinSoup(geo, faces, matrix, 0, 0);
  return {
    centroid: probe.centroid.clone(),
    normal: probe.normal.clone(),
    area: probe.area,
  };
}

export interface ThroughCutResult {
  /** Las dos mitades, de mayor a menor volumen. */
  pieces: Manifold[];
  /** Área de la región que define el corte (mm²). */
  area: number;
  /** Grosor del corte (holgura incluida), que es el hueco entre las mitades. */
  kerf: number;
  /** Volumen perdido en el corte, que no se puede imprimir (polvo). */
  lostVolume: number;
}

/**
 * «Aplicar corte» completo: la región pintada define **dónde** se parte la
 * pieza, y el corte la atraviesa de parte a parte. Devuelve las dos mitades,
 * que encajan entre sí salvo por la holgura.
 *
 * CÓMO FUNCIONA: de la región se sacan dos cosas —su centroide y su normal
 * media ponderada por área— que juntas **definen un plano**. La pieza se parte
 * con ese plano, igual que «Cortar por plano» pero sin tener que elegir eje ni
 * escribir el desplazamiento: basta con pintar por dónde quieres cortar.
 *
 * La primera versión extruía la silueta de la región a través del modelo, y
 * era un error: una franja estrecha se convertía en una losa y partía un
 * cacho en vez de la pieza (medido: 118595.8 / 1.3 mm³ en vez de dos mitades
 * parejas). Un plano ajustado a la región divide donde el usuario ha apuntado,
 * y por eso es lo que se ha quedado.
 *
 * No es lo mismo que `extractBySelection`: aquel saca un tapón poco profundo
 * (para un detalle de otro color); este parte la pieza en dos (para que quepa
 * en la cama de la impresora).
 *
 * `clearance` es el juego entre las dos mitades: se obtiene retirando una losa
 * de ese grosor con dos `trimByPlane`. Es el mismo hueco que deja el cabezal
 * de impresión, y evita que las dos partes se fundan al imprimirlas.
 *
 * NO recibe el módulo de Manifold a propósito: solo llama a `trimByPlane` sobre
 * el sólido que le pasan, así que no construye nada nuevo. (Parámetro que se
 * olvidó quitar y que `noUnusedParameters`painter delata.)
 */
export function splitThroughSelection(
  base: Manifold,
  geo: THREE.BufferGeometry,
  faces: Set<number>,
  matrix: THREE.Matrix4,
  clearance: number,
): ThroughCutResult {
  const c = Math.max(clearance, 0);

  // `fitPlaneToFaces` da el plano que define el corte. Reutilizado por el
  // preview, que dibuja este mismo plano sin hacer el booleano.
  const plane = fitPlaneToFaces(geo, faces, matrix);
  const n = plane.normal;
  const originOffset = plane.centroid.dot(n);

  // `trimByPlane` conserva el lado NEGATIVO de cada plano, así que la mitad
  // de arriba se pide con la normal invertida. Separando los dos planos
  // `c / 2` se queda una losa de grosor `c` en medio: la holgura.
  const volumeBefore = base.volume();
  const minus = base.trimByPlane([n.x, n.y, n.z], originOffset + c / 2);
  const plus = base.trimByPlane([-n.x, -n.y, -n.z], -originOffset + c / 2);
  if (plus.isEmpty() || minus.isEmpty()) {
    throw new Error(
      "El plano del corte no atraviesa la pieza: pinta la zona un poco más " +
        "hacia dentro del modelo.",
    );
  }

  const parts = [plus, minus]
    .filter((p) => !p.isEmpty())
    .sort((a, b) => b.volume() - a.volume());

  return {
    pieces: parts,
    area: plane.area,
    kerf: c,
    lostVolume: volumeBefore - parts.reduce((s, p) => s + p.volume(), 0),
  };
}

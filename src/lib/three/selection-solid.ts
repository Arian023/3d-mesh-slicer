// Cierre local de una superficie pintada. No usa la cámara ni extruye su silueta.
import * as THREE from "three";

export interface ClosedSelection {
  geometry: THREE.BufferGeometry;
  caps: THREE.BufferGeometry;
  capFaces: Set<number>[];
  area: number;
  volume: number;
}

const SELECTION_ERROR =
  "La selección no encierra una pieza. Pinta todas sus caras, incluidos los lados y la cara posterior, y limpia o rellena los bordes.";

/** Conserva la piel seleccionada de una malla soldada y cierra sus contornos. */
export function closeSelectedSurface(
  geo: THREE.BufferGeometry,
  faces: Set<number>,
  matrix: THREE.Matrix4,
): ClosedSelection {
  if (faces.size === 0)
    throw new Error("Pinta primero la zona que quieres extraer.");
  const pos = geo.attributes.position;
  const index = geo.index;
  const count = (index?.count ?? pos.count) / 3;
  const vertices = new Map<number, number>();
  const points: THREE.Vector3[] = [];
  const triangles: number[] = [];
  const edges = new Map<string, { u: number; v: number; count: number }>();
  const vertex = (id: number) => {
    let local = vertices.get(id);
    if (local === undefined) {
      local = points.length;
      vertices.set(id, local);
      points.push(
        new THREE.Vector3().fromBufferAttribute(pos, id).applyMatrix4(matrix),
      );
    }
    return local;
  };
  let area = 0;
  const triangle = new THREE.Triangle();
  for (const f of faces) {
    if (!Number.isInteger(f) || f < 0 || f >= count)
      throw new Error(SELECTION_ERROR);
    const ids = [0, 1, 2].map((k) =>
      vertex(index ? index.getX(f * 3 + k) : f * 3 + k),
    );
    triangles.push(...ids);
    area += triangle
      .set(points[ids[0]], points[ids[1]], points[ids[2]])
      .getArea();
    for (let k = 0; k < 3; k++) {
      const u = ids[k],
        v = ids[(k + 1) % 3];
      const key = `${Math.min(u, v)}_${Math.max(u, v)}`;
      const previous = edges.get(key);
      if (previous) {
        if (previous.u !== v || previous.v !== u || previous.count !== 1)
          throw new Error(SELECTION_ERROR);
        previous.count++;
      } else edges.set(key, { u, v, count: 1 });
    }
  }
  const next = new Map<number, number>();
  const incoming = new Set<number>();
  for (const { u, v, count } of edges.values()) {
    if (count !== 1) continue;
    if (next.has(u) || incoming.has(v)) throw new Error(SELECTION_ERROR);
    next.set(u, v);
    incoming.add(v);
  }
  const caps: number[] = [];
  const capFaces: Set<number>[] = [];
  const normal = new THREE.Vector3();
  const cross = new THREE.Vector3();
  while (next.size > 0) {
    const start = next.keys().next().value!;
    const loop: number[] = [];
    let id = start;
    do {
      loop.push(id);
      const successor = next.get(id);
      if (successor === undefined) throw new Error(SELECTION_ERROR);
      next.delete(id);
      id = successor;
    } while (id !== start);
    // La tapa debe recorrer las aristas al revés que la superficie pintada.
    loop.reverse();
    if (loop.length < 3) throw new Error(SELECTION_ERROR);
    normal.set(0, 0, 0);
    const origin = points[loop[0]];
    for (let i = 0; i < loop.length; i++) {
      const a = points[loop[i]].clone().sub(origin);
      const b = points[loop[(i + 1) % loop.length]].clone().sub(origin);
      normal.add(cross.crossVectors(a, b));
    }
    if (normal.lengthSq() < 1e-20) throw new Error(SELECTION_ERROR);
    normal.normalize();
    const x = new THREE.Vector3(
      Math.abs(normal.y) < 0.9 ? 0 : 1,
      Math.abs(normal.y) < 0.9 ? 1 : 0,
      0,
    )
      .cross(normal)
      .normalize();
    const y = normal.clone().cross(x);
    const projected = loop.map((i) => {
      const p = points[i].clone().sub(origin);
      return new THREE.Vector2(p.dot(x), p.dot(y));
    });
    const cap = THREE.ShapeUtils.triangulateShape(projected, []);
    if (cap.length !== loop.length - 2) throw new Error(SELECTION_ERROR);
    const group = new Set<number>();
    for (const [a, b, c] of cap) {
      group.add(caps.length / 3);
      caps.push(loop[a], loop[b], loop[c]);
    }
    capFaces.push(group);
  }
  const all = [...triangles, ...caps];
  let volume = 0;
  // Origen local para no perder precisión con piezas trasladadas lejos de 0.
  const origin = points[0];
  for (let i = 0; i < all.length; i += 3) {
    const a = points[all[i]].clone().sub(origin);
    const b = points[all[i + 1]].clone().sub(origin);
    const c = points[all[i + 2]].clone().sub(origin);
    volume += a.dot(cross.crossVectors(b, c)) / 6;
  }
  const bounds = new THREE.Box3().setFromPoints(points);
  const diagonal = bounds.getSize(new THREE.Vector3()).length();
  if (volume <= Math.max(1e-9, diagonal ** 3 * 1e-10))
    throw new Error(SELECTION_ERROR);
  const positions = Float32Array.from(points.flatMap((p) => [p.x, p.y, p.z]));
  const make = (indices: number[]) => {
    const result = new THREE.BufferGeometry();
    result.setAttribute(
      "position",
      new THREE.BufferAttribute(positions.slice(), 3),
    );
    result.setIndex(indices);
    result.computeVertexNormals();
    return result;
  };
  return { geometry: make(all), caps: make(caps), capFaces, area, volume };
}

// Fase 2: selección de caras con BVH (pincel / región / lazo) + utilidades.
// Visualización por caras en una capa independiente (naranja = seleccionado).

import * as THREE from "three";
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
} from "three-mesh-bvh";

let bvhPatched = false;
export function patchBVH() {
  if (bvhPatched) return;
  (
    THREE.BufferGeometry.prototype as unknown as Record<string, unknown>
  ).computeBoundsTree = computeBoundsTree;
  (
    THREE.BufferGeometry.prototype as unknown as Record<string, unknown>
  ).disposeBoundsTree = disposeBoundsTree;
  (THREE.Mesh.prototype as unknown as Record<string, unknown>).raycast =
    acceleratedRaycast;
  bvhPatched = true;
}

const HIGHLIGHT = new THREE.Color("#ff5a2a");
/** Color del preview de hover: distinto del de la selección a propósito. */
const HOVER = new THREE.Color("#00e5ff");

/**
 * Techo de caras para el preview de hover (Fase 8). Medido con
 * `scripts/bench-region-hover.mjs` sobre esferas indexadas:
 *   924 caras  → p95   2.4 ms (60fps holgado)
 *   9 940      → p95   6.1 ms (60fps)
 *  49 612      → p95  29.0 ms (solo 30fps)
 * 199 080      → p95 159.0 ms (inservible)
 * Por encima de este techo el hover no calcula la región entera: resalta solo
 * la cara bajo el cursor, que es O(1) con el raycast acelerado por BVH.
 */
export const HOVER_MAX_FACES = 60_000;

/**
 * Criterio de erosión de `smooth()`: una cara se pela si le quedan **menos de
 * 3** vecinos seleccionados, es decir, si conserva alguna arista en el borde
 * de la selección.
 *
 * OJO: el valor es 2 y no 1. Con `<= 1` la erosión es prácticamente inerte
 * porque en una malla cerrada el 99% de las caras del borde tiene ya 2 de sus
 * 3 vecinos dentro: solo se pelan las esquinas sueltas. Medido sobre un
 * casquete de esfera (2976 caras, 1488 seleccionadas):
 *
 *   `<= 1` -> 0, 0, 0, 0, 0 caras para Junta 1/2/3/5/10
 *   `<= 2` -> 48, 96, 144, 240, 480 (una capa de anillo por pasada)
 *
 * (Las cifras de 125/246/363/585/1070 que aparecen en `.ai/RULES.md` se
 * midieron sobre una esfera con la costura de UV sin fundir, 1615 vértices;
 * con la malla bien soldada de la app son 48 por pasada. La conclusión es la
 * misma: `2` pela un anillo entero y `1` no pela nada. Cubierto por
 * `selection.test.ts`.)
 */
export const SMOOTH_EDGE_NEIGHBOURS = 2;

export type StdMesh = THREE.Mesh<
  THREE.BufferGeometry,
  THREE.MeshStandardMaterial
>;

interface SelData {
  selected: Set<number>;
  /** Caras del preview de hover. Vacío = no hay preview. Nunca toca `selected`. */
  hover: Set<number>;
  adjacency: Map<number, number[]>;
  faceNormals: Float32Array;
  faceCount: number;
  overlay: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

function faceNormal(
  pos: THREE.BufferAttribute,
  a: number,
  b: number,
  c: number,
  out: THREE.Vector3,
) {
  const ax = pos.getX(a),
    ay = pos.getY(a),
    az = pos.getZ(a);
  const bx = pos.getX(b),
    by = pos.getY(b),
    bz = pos.getZ(b);
  const cx = pos.getX(c),
    cy = pos.getY(c),
    cz = pos.getZ(c);
  const abx = bx - ax,
    aby = by - ay,
    abz = bz - az;
  const acx = cx - ax,
    acy = cy - ay,
    acz = cz - az;
  out.set(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
  const len = out.length() || 1;
  out.divideScalar(len);
  return out;
}

export class SelectionManager {
  private cache = new Map<string, SelData>();
  private raycaster = new THREE.Raycaster();

  /** Prepara una malla: BVH, adyacencia y capa de resaltado. Idempotente. */
  ensure(mesh: StdMesh) {
    patchBVH();
    const geo = mesh.geometry;
    const key = mesh.uuid;
    if (this.cache.has(key)) return;

    (geo as unknown as { computeBoundsTree: () => void }).computeBoundsTree();

    // Atributo color para resaltar selección.
    if (!geo.hasAttribute("color")) {
      const n = geo.attributes.position.count;
      const colors = new Float32Array(n * 3).fill(1);
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
    mesh.material.vertexColors = true;
    mesh.material.needsUpdate = true;

    const index = geo.index;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const faceCount = index ? index.count / 3 : pos.count / 3;
    const normals = new Float32Array(faceCount * 3);
    const v = new THREE.Vector3();
    const adjacency = new Map<number, number[]>();

    if (index) {
      const edgeMap = new Map<string, number[]>();
      for (let f = 0; f < faceCount; f++) {
        const a = index.getX(f * 3),
          b = index.getX(f * 3 + 1),
          c = index.getX(f * 3 + 2);
        faceNormal(pos, a, b, c, v);
        normals[f * 3] = v.x;
        normals[f * 3 + 1] = v.y;
        normals[f * 3 + 2] = v.z;
        const edges: Array<[number, number]> = [
          [Math.min(a, b), Math.max(a, b)],
          [Math.min(b, c), Math.max(b, c)],
          [Math.min(c, a), Math.max(c, a)],
        ];
        for (const [e0, e1] of edges) {
          const k = `${e0}_${e1}`;
          const arr = edgeMap.get(k);
          if (arr) arr.push(f);
          else edgeMap.set(k, [f]);
        }
      }
      for (const faces of edgeMap.values()) {
        for (let i = 0; i < faces.length; i++) {
          for (let j = 0; j < faces.length; j++) {
            if (i === j) continue;
            const f = faces[i],
              g = faces[j];
            let arr = adjacency.get(f);
            if (!arr) {
              arr = [];
              adjacency.set(f, arr);
            }
            if (!arr.includes(g)) arr.push(g);
          }
        }
      }
    } else {
      for (let f = 0; f < faceCount; f++) {
        faceNormal(pos, f * 3, f * 3 + 1, f * 3 + 2, v);
        normals[f * 3] = v.x;
        normals[f * 3 + 1] = v.y;
        normals[f * 3 + 2] = v.z;
      }
    }

    const overlay = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    overlay.name = "selection-overlay";
    overlay.raycast = () => {};
    mesh.add(overlay);
    this.cache.set(key, {
      selected: new Set(),
      hover: new Set(),
      adjacency,
      faceNormals: normals,
      faceCount,
      overlay,
    });
  }

  data(mesh: StdMesh): SelData | undefined {
    return this.cache.get(mesh.uuid);
  }

  forget(mesh: StdMesh) {
    const data = this.cache.get(mesh.uuid);
    if (data) {
      mesh.remove(data.overlay);
      data.overlay.geometry.dispose();
      data.overlay.material.dispose();
    }
    this.cache.delete(mesh.uuid);
  }

  get count(): number {
    let n = 0;
    for (const d of this.cache.values()) n += d.selected.size;
    return n;
  }

  countFor(mesh: StdMesh): number {
    return this.cache.get(mesh.uuid)?.selected.size ?? 0;
  }

  /** Pinta con pincel esférico alrededor del punto de impacto. */
  brush(
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
    camera: THREE.Camera,
    ndc: THREE.Vector2,
    radiusWorld: number,
    erase: boolean,
  ): number {
    this.ensure(mesh);
    const data = this.cache.get(mesh.uuid);
    if (!data) return 0;
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObject(mesh, false);
    if (hits.length === 0) return 0;
    const hit = hits[0];
    const center = hit.point.clone();
    mesh.worldToLocal(center);
    const sphere = new THREE.Sphere(center, radiusWorld);
    const worldPoint = new THREE.Vector3();
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const index = geo.index;
    const tri = new THREE.Triangle();
    const va = new THREE.Vector3(),
      vb = new THREE.Vector3(),
      vc = new THREE.Vector3();
    let changed = 0;

    const testFace = (f: number) => {
      if (index) {
        va.fromBufferAttribute(pos, index.getX(f * 3));
        vb.fromBufferAttribute(pos, index.getX(f * 3 + 1));
        vc.fromBufferAttribute(pos, index.getX(f * 3 + 2));
      } else {
        va.fromBufferAttribute(pos, f * 3);
        vb.fromBufferAttribute(pos, f * 3 + 1);
        vc.fromBufferAttribute(pos, f * 3 + 2);
      }
      tri.set(va, vb, vc);
      // Intersección real en mundo: también pinta triángulos grandes y piezas escaladas.
      tri.a.applyMatrix4(mesh.matrixWorld);
      tri.b.applyMatrix4(mesh.matrixWorld);
      tri.c.applyMatrix4(mesh.matrixWorld);
      tri.closestPointToPoint(hit.point, worldPoint);
      if (worldPoint.distanceToSquared(hit.point) > radiusWorld * radiusWorld)
        return;
      const has = data.selected.has(f);
      if (!erase && !has) {
        data.selected.add(f);
        changed++;
      }
      if (erase && has) {
        data.selected.delete(f);
        changed++;
      }
    };

    // Candidatos vía BVH cuando existe.
    const tree = (
      geo as unknown as { boundsTree?: { shapecast: (o: unknown) => void } }
    ).boundsTree;
    if (tree) {
      // Radio conservador en local; la aceptación exacta sigue siendo en mundo.
      const e = mesh.matrixWorld.clone().invert().elements;
      sphere.radius *= Math.sqrt(
        e[0] ** 2 +
          e[1] ** 2 +
          e[2] ** 2 +
          e[4] ** 2 +
          e[5] ** 2 +
          e[6] ** 2 +
          e[8] ** 2 +
          e[9] ** 2 +
          e[10] ** 2,
      );
      const box = new THREE.Box3().setFromCenterAndSize(
        sphere.center,
        new THREE.Vector3(
          sphere.radius * 2,
          sphere.radius * 2,
          sphere.radius * 2,
        ),
      );
      const seen = new Set<number>();
      tree.shapecast({
        intersectsBounds: (b: THREE.Box3) => b.intersectsBox(box),
        intersectsTriangle: (_t: unknown, fi: number) => {
          if (!seen.has(fi)) {
            seen.add(fi);
            testFace(fi);
          }
        },
      });
    } else {
      for (let f = 0; f < data.faceCount; f++) testFace(f);
    }
    if (changed > 0) this.refreshColors(mesh);
    return changed;
  }

  /**
   * Recolecta la región conexa por normales que cuelgue de la cara bajo el
   * cursor, SIN modificar la selección. Es la base de `region()` (al pintar) y
   * del preview de hover (al pasar el ratón): un solo flood fill, dos usos.
   *
   * `maxFaces` acota el trabajo: en mallas grandes la región entera puede
   * superar el presupuesto de un frame (ver `HOVER_MAX_FACES`).
   */
  private collectRegion(
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
    camera: THREE.Camera,
    ndc: THREE.Vector2,
    maxAngleDeg: number,
    maxFaces: number,
  ): Set<number> {
    const data = this.cache.get(mesh.uuid);
    const out = new Set<number>();
    if (!data) return out;
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObject(mesh, false);
    if (hits.length === 0) return out;
    const startFace = (hits[0] as unknown as { faceIndex?: number }).faceIndex;
    if (startFace === undefined) return out;

    const cosLimit = Math.cos((maxAngleDeg * Math.PI) / 180);
    const visited = new Set<number>([startFace]);
    const queue = [startFace];
    const n = data.faceNormals;
    out.add(startFace);
    while (queue.length > 0) {
      const f = queue.pop()!;
      const fx = n[startFace * 3],
        fy = n[startFace * 3 + 1],
        fz = n[startFace * 3 + 2];
      for (const g of data.adjacency.get(f) ?? []) {
        if (visited.has(g)) continue;
        visited.add(g);
        const dot = fx * n[g * 3] + fy * n[g * 3 + 1] + fz * n[g * 3 + 2];
        if (dot >= cosLimit) {
          out.add(g);
          queue.push(g);
        }
      }
      // Tope duro: antes de agotar la cola y de respeto al presupuesto.
      if (out.size >= maxFaces || visited.size > 400000) break;
    }
    return out;
  }

  /**
   * Calcula qué se pintaría con la herramienta Región en `ndc`, sin pintar
   * nada. Devuelve las caras del preview (el hover) o `null` si el puntero no
   * está sobre la malla.
   *
   * En mallas por encima de `HOVER_MAX_FACES` no se recorre la región entera
   * (159 ms a 200k caras, según `bench-region-hover.mjs`): se devuelve solo la
   * cara bajo el cursor, que es un raycast BVH O(1). El usuario siempre ve
   * algo bajo el ratón; lo que pierde es el delineado de la región completa.
   */
  previewRegion(
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
    camera: THREE.Camera,
    ndc: THREE.Vector2,
    maxAngleDeg: number,
  ): Set<number> | null {
    this.ensure(mesh);
    const data = this.cache.get(mesh.uuid);
    if (!data) return null;
    if (data.faceCount > HOVER_MAX_FACES) {
      this.raycaster.setFromCamera(ndc, camera);
      const hits = this.raycaster.intersectObject(mesh, false);
      if (hits.length === 0) return null;
      const fi = (hits[0] as unknown as { faceIndex?: number }).faceIndex;
      return fi === undefined ? null : new Set([fi]);
    }
    const region = this.collectRegion(
      mesh,
      camera,
      ndc,
      maxAngleDeg,
      HOVER_MAX_FACES,
    );
    return region.size > 0 ? region : null;
  }

  /** Fija (o limpia con `null`) el preview de hover. No toca `selected`. */
  setHover(mesh: StdMesh, faces: Set<number> | null): boolean {
    const data = this.cache.get(mesh.uuid);
    if (!data) return false;
    const next = faces ?? new Set<number>();
    // Evita repintar cuando el preview no ha cambiado de verdad.
    if (next.size === data.hover.size) {
      let same = true;
      for (const f of next) {
        if (!data.hover.has(f)) {
          same = false;
          break;
        }
      }
      if (same) return false;
    }
    data.hover = next;
    this.refreshColors(mesh);
    return true;
  }

  /** Región conexa cuyas normales se parecen a la cara bajo el cursor. */
  region(
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
    camera: THREE.Camera,
    ndc: THREE.Vector2,
    maxAngleDeg: number,
    erase: boolean,
  ): number {
    this.ensure(mesh);
    const data = this.cache.get(mesh.uuid);
    if (!data) return 0;
    // El hover se descarta al pintar de verdad: la selección manda.
    if (data.hover.size > 0) {
      data.hover = new Set();
    }
    const region = this.collectRegion(mesh, camera, ndc, maxAngleDeg, Infinity);
    if (region.size === 0) return 0;
    let changed = 0;
    for (const f of region) {
      const has = data.selected.has(f);
      if (!erase && !has) {
        data.selected.add(f);
        changed++;
      }
      if (erase && has) {
        data.selected.delete(f);
        changed++;
      }
    }
    if (changed > 0) this.refreshColors(mesh);
    return changed;
  }

  /** Selección por polígono en pantalla (centroides frontales dentro del lazo). */
  lasso(
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
    camera: THREE.Camera,
    polygonPx: Array<{ x: number; y: number }>,
    canvasRect: DOMRect,
    erase: boolean,
  ): number {
    this.ensure(mesh);
    const data = this.cache.get(mesh.uuid);
    if (!data) return 0;
    const geo = mesh.geometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const index = geo.index;
    const va = new THREE.Vector3(),
      vb = new THREE.Vector3(),
      vc = new THREE.Vector3();
    const centroid = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const viewDir = new THREE.Vector3();
    camera.getWorldDirection(viewDir);
    let changed = 0;

    const inside = (x: number, y: number) => {
      let c = false;
      for (let i = 0, j = polygonPx.length - 1; i < polygonPx.length; j = i++) {
        const xi = polygonPx[i].x,
          yi = polygonPx[i].y;
        const xj = polygonPx[j].x,
          yj = polygonPx[j].y;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
          c = !c;
      }
      return c;
    };

    const m = mesh.matrixWorld;
    for (let f = 0; f < data.faceCount; f++) {
      if (index) {
        va.fromBufferAttribute(pos, index.getX(f * 3));
        vb.fromBufferAttribute(pos, index.getX(f * 3 + 1));
        vc.fromBufferAttribute(pos, index.getX(f * 3 + 2));
      } else {
        va.fromBufferAttribute(pos, f * 3);
        vb.fromBufferAttribute(pos, f * 3 + 1);
        vc.fromBufferAttribute(pos, f * 3 + 2);
      }
      centroid.set(
        (va.x + vb.x + vc.x) / 3,
        (va.y + vb.y + vc.y) / 3,
        (va.z + vb.z + vc.z) / 3,
      );
      centroid.applyMatrix4(m);
      // Solo caras frontales (evita seleccionar la cara oculta trasera).
      normal.set(
        data.faceNormals[f * 3],
        data.faceNormals[f * 3 + 1],
        data.faceNormals[f * 3 + 2],
      );
      normal.transformDirection(m);
      if (normal.dot(viewDir) > -0.05) continue;
      const p = centroid.clone().project(camera);
      const x = ((p.x + 1) / 2) * canvasRect.width;
      const y = ((1 - p.y) / 2) * canvasRect.height;
      if (!inside(x, y)) continue;
      const has = data.selected.has(f);
      if (!erase && !has) {
        data.selected.add(f);
        changed++;
      }
      if (erase && has) {
        data.selected.delete(f);
        changed++;
      }
    }
    if (changed > 0) this.refreshColors(mesh);
    return changed;
  }

  /** Crear = dilatar la selección un anillo. */
  grow(mesh: StdMesh): number {
    const data = this.cache.get(mesh.uuid);
    if (!data || data.selected.size === 0) return 0;
    const add: number[] = [];
    for (const f of data.selected) {
      for (const g of data.adjacency.get(f) ?? []) {
        if (!data.selected.has(g)) add.push(g);
      }
    }
    for (const g of add) data.selected.add(g);
    if (add.length > 0) this.refreshColors(mesh);
    return add.length;
  }

  /**
   * Suavizar = erosión de la selección, una capa de borde por pasada.
   * Una cara se considera de borde si le queda alguna arista sin compartir con
   * otra cara seleccionada; en una malla cerrada eso equivale a tener menos de
   * 3 vecinos seleccionados (`SMOOTH_EDGE_NEIGHBOURS`). `iterations` (el slider
   * «Junta») decide cuántas capas se pelan: cada pasada recalcula sobre el
   * estado ya erosionado, así que el resultado es acumulativo y monótono.
   *
   * Sin selección, o con toda la malla seleccionada, no hay borde y no se pela
   * nada: no es un bug, es que no hay frontera que erosionar.
   */
  smooth(mesh: StdMesh, iterations = 1): number {
    const data = this.cache.get(mesh.uuid);
    if (!data || data.selected.size === 0) return 0;
    let total = 0;
    for (let pass = 0; pass < Math.max(1, iterations); pass++) {
      const remove: number[] = [];
      for (const f of data.selected) {
        const neigh = data.adjacency.get(f) ?? [];
        // Menos de 3 vecinos = alguna arista en el borde de la selección.
        let selNeigh = 0;
        for (const g of neigh) if (data.selected.has(g)) selNeigh++;
        if (selNeigh <= SMOOTH_EDGE_NEIGHBOURS) remove.push(f);
      }
      // Poda: sin caras que pelar, seguir iterando no aporta nada.
      if (remove.length === 0) break;
      for (const f of remove) data.selected.delete(f);
      total += remove.length;
    }
    if (total > 0) this.refreshColors(mesh);
    return total;
  }

  /** Rellenar = cerrar huecos rodeados de selección. */
  fill(mesh: StdMesh): number {
    const data = this.cache.get(mesh.uuid);
    if (!data || data.selected.size === 0) return 0;
    let total = 0;
    for (let pass = 0; pass < 5; pass++) {
      const add: number[] = [];
      for (let f = 0; f < data.faceCount; f++) {
        if (data.selected.has(f)) continue;
        const neigh = data.adjacency.get(f) ?? [];
        if (neigh.length >= 3 && neigh.every((g) => data.selected.has(g)))
          add.push(f);
      }
      if (add.length === 0) break;
      for (const f of add) data.selected.add(f);
      total += add.length;
    }
    if (total > 0) this.refreshColors(mesh);
    return total;
  }

  invert(mesh: StdMesh): number {
    const data = this.cache.get(mesh.uuid);
    if (!data) return 0;
    const next = new Set<number>();
    for (let f = 0; f < data.faceCount; f++) {
      if (!data.selected.has(f)) next.add(f);
    }
    const n = Math.abs(next.size - data.selected.size);
    data.selected.clear();
    for (const f of next) data.selected.add(f);
    this.refreshColors(mesh);
    return n;
  }

  clear(mesh: StdMesh) {
    const data = this.cache.get(mesh.uuid);
    if (!data) return;
    data.selected.clear();
    this.refreshColors(mesh);
  }

  /** Caras seleccionadas (copia, para instantáneas del historial). */
  selectedFaces(mesh: StdMesh): number[] {
    return Array.from(this.cache.get(mesh.uuid)?.selected ?? []);
  }

  /** Restaura una selección guardada (tras Deshacer/Rehacer). */
  restore(mesh: StdMesh, faces: number[]) {
    this.ensure(mesh);
    const data = this.cache.get(mesh.uuid);
    if (!data) return;
    data.selected.clear();
    for (const f of faces) {
      if (Number.isInteger(f) && f >= 0 && f < data.faceCount)
        data.selected.add(f);
    }
    this.refreshColors(mesh);
  }

  clearAll() {
    for (const [, d] of this.cache) {
      d.selected.clear();
      d.hover = new Set();
      d.overlay.visible = false;
    }
  }

  refreshColors(
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
  ) {
    const data = this.cache.get(mesh.uuid);
    const geo = mesh.geometry;
    const colorAttr = geo.getAttribute("color") as
      THREE.BufferAttribute | undefined;
    if (!data || !colorAttr) return;
    const index = geo.index;
    // Los colores por vértice soldado sangran a caras no seleccionadas.
    // Dibujar solo las caras exactas, sin alterar índices ni la adyacencia.
    (colorAttr.array as Float32Array).fill(1);
    colorAttr.needsUpdate = true;
    const faces = new Set([...data.hover, ...data.selected]);
    const positions = new Float32Array(faces.size * 9);
    const colors = new Float32Array(positions.length);
    const pos = geo.attributes.position;
    let offset = 0;
    for (const f of faces) {
      const c = data.selected.has(f) ? HIGHLIGHT : HOVER;
      for (let k = 0; k < 3; k++) {
        const vi = index ? index.getX(f * 3 + k) : f * 3 + k;
        positions.set([pos.getX(vi), pos.getY(vi), pos.getZ(vi)], offset);
        colors.set([c.r, c.g, c.b], offset);
        offset += 3;
      }
    }
    const overlayGeo = new THREE.BufferGeometry();
    overlayGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    overlayGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    data.overlay.geometry.dispose();
    data.overlay.geometry = overlayGeo;
    data.overlay.visible = faces.size > 0;
  }
}

// Parser 3MF mínimo (núcleo + extensión production `p:path`).
// El ThreeMFLoader de three no resuelve componentes externos, que es justo lo
// que exportan los laminadores (Bambu/Creality/Prusa): mallas en
// `3D/Objects/*.model` referenciadas desde el modelo raíz.
// Devuelve una malla horneada (transform acumulado aplicado) por cada pieza
// del plato (`build`), lista para el pipeline habitual (soldar → BVH → Manifold).

import * as THREE from "three";
import { unzipSync } from "three/examples/jsm/libs/fflate.module.js";
import {
  MAX_DECOMPRESSED_BYTES,
  MAX_PIECES_PER_FILE,
  MAX_TRIS_PER_PIECE,
} from "./limits.js";

export interface ParsedMesh {
  name: string;
  positions: Float32Array;
  index: Uint32Array;
}

interface RawMesh {
  verts: Float32Array;
  tris: Uint32Array;
}

interface RawComp {
  objectId: string;
  path: string | null;
  matrix: THREE.Matrix4;
}

interface RawObject {
  id: string;
  name: string | null;
  mesh: RawMesh | null;
  components: RawComp[];
}

interface RawPart {
  unitScale: number;
  objects: Map<string, RawObject>;
  build: Array<{ objectId: string; matrix: THREE.Matrix4 }>;
}

const UNIT_TO_MM: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  meter: 1000,
  inch: 25.4,
  foot: 304.8,
};

function localTag(e: Element): string {
  return e.localName ?? e.tagName;
}

/** Hijos directos con ese tag (getElementsByTagName es profundo: no sirve). */
function children(parent: Element | Document, tag: string): Element[] {
  const out: Element[] = [];
  const root: Element =
    (parent as Document).documentElement ?? (parent as Element);
  const kids = root.childNodes;
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i];
    if (n.nodeType === 1 && localTag(n as Element) === tag)
      out.push(n as Element);
  }
  return out;
}

function attrNS(e: Element, local: string): string | null {
  const attrs = e.attributes;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if ((a.localName ?? a.name) === local) return a.value;
  }
  return null;
}

/** Matriz 3MF (row-vector, 12 valores) → THREE.Matrix4 (igual que ThreeMFLoader). */
export function parseTransform3MF(s: string | null): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  if (!s) return m;
  const t = s.trim().split(/\s+/).map(Number);
  if (t.length !== 12 || t.some((n) => Number.isNaN(n))) return m;
  m.set(
    t[0],
    t[3],
    t[6],
    t[9],
    t[1],
    t[4],
    t[7],
    t[10],
    t[2],
    t[5],
    t[8],
    t[11],
    0,
    0,
    0,
    1,
  );
  return m;
}

function parsePart(
  text: string,
  opts: { maxTris: number } = { maxTris: MAX_TRIS_PER_PIECE },
): RawPart {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const model = doc.documentElement;
  if (!model || localTag(model) !== "model") {
    throw new Error("3MF: documento .model sin raíz <model>.");
  }
  const unit = model.getAttribute("unit") ?? "millimeter";
  const unitScale = UNIT_TO_MM[unit.toLowerCase()] ?? 1;

  const objects = new Map<string, RawObject>();
  for (const res of children(model, "resources")) {
    for (const o of children(res, "object")) {
      const id = o.getAttribute("id");
      if (!id) continue;
      const obj: RawObject = {
        id,
        name: o.getAttribute("name"),
        mesh: null,
        components: [],
      };
      const meshEl = children(o, "mesh")[0];
      if (meshEl) {
        const verts: number[] = [];
        for (const vs of children(meshEl, "vertices")) {
          for (const v of children(vs, "vertex")) {
            // Tope DURANTE el parseo: un XML malicioso con cientos de millones
            // de vértices agotaría la memoria antes de llegar a ninguna
            // comprobación posterior.
            if (verts.length / 3 >= opts.maxTris * 3) {
              throw new Error(
                `3MF: la malla supera el máximo de ${opts.maxTris.toLocaleString("es")} triángulos por pieza.`,
              );
            }
            verts.push(
              parseFloat(v.getAttribute("x") ?? "0"),
              parseFloat(v.getAttribute("y") ?? "0"),
              parseFloat(v.getAttribute("z") ?? "0"),
            );
          }
        }
        const tris: number[] = [];
        for (const ts of children(meshEl, "triangles")) {
          for (const t of children(ts, "triangle")) {
            if (tris.length / 3 >= opts.maxTris) {
              throw new Error(
                `3MF: la malla supera el máximo de ${opts.maxTris.toLocaleString("es")} triángulos por pieza.`,
              );
            }
            tris.push(
              parseInt(t.getAttribute("v1") ?? "0", 10),
              parseInt(t.getAttribute("v2") ?? "0", 10),
              parseInt(t.getAttribute("v3") ?? "0", 10),
            );
          }
        }
        obj.mesh = {
          verts: new Float32Array(verts),
          tris: new Uint32Array(tris),
        };
      }
      for (const comps of children(o, "components")) {
        for (const c of children(comps, "component")) {
          const objectId = c.getAttribute("objectid");
          if (!objectId) continue;
          obj.components.push({
            objectId,
            path: attrNS(c, "path"),
            matrix: parseTransform3MF(c.getAttribute("transform")),
          });
        }
      }
      objects.set(id, obj);
    }
  }

  const build: RawPart["build"] = [];
  for (const b of children(model, "build")) {
    for (const item of children(b, "item")) {
      if (item.getAttribute("printable") === "0") continue;
      const objectId = item.getAttribute("objectid");
      if (!objectId) continue;
      build.push({
        objectId,
        matrix: parseTransform3MF(item.getAttribute("transform")),
      });
    }
  }

  return { unitScale, objects, build };
}

function normZipPath(p: string, baseDir: string): string {
  let rel = p.replace(/^\/+/, "");
  if (!rel.startsWith(baseDir) && !p.startsWith("/")) rel = `${baseDir}/${rel}`;
  // Normalización léxica (resuelve `.` y `..`): todo queda en memoria y la
  // búsqueda es exacta, así que un `../` fuera del ZIP falla cerrado; sin
  // normalizar, `3D/../3D/x.model` y `3D/x.model` serían claves distintas.
  const parts: string[] = [];
  for (const seg of rel
    .replace(/\/\.\//g, "/")
    .replace(/\/{2,}/g, "/")
    .split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join("/");
}

function dirOf(zipPath: string): string {
  const i = zipPath.lastIndexOf("/");
  return i < 0 ? "" : zipPath.slice(0, i);
}

/**
 * Parsea un .3mf y devuelve las piezas del plato con transforms horneados.
 * `baseName` se usa para nombrar las piezas (p. ej. "brackets » objeto 1").
 *
 * `opts` permite inyectar topes menores en tests; en producción mandan los de
 * `limits.ts`.
 */
export function parse3MF(
  data: ArrayBuffer,
  baseName: string,
  opts: {
    maxDecompressedBytes?: number;
    maxTris?: number;
    maxPieces?: number;
  } = {},
): ParsedMesh[] {
  const {
    maxDecompressedBytes = MAX_DECOMPRESSED_BYTES,
    maxTris = MAX_TRIS_PER_PIECE,
    maxPieces = MAX_PIECES_PER_FILE,
  } = opts;
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(new Uint8Array(data)) as Record<string, Uint8Array>;
  } catch {
    throw new Error("3MF: el archivo no es un ZIP válido.");
  }
  // Tope anti zip-bomb ANTES de decodificar nada: la suma descomprimida es lo
  // que comería la memoria.
  let total = 0;
  for (const v of Object.values(zip)) {
    total += v.length;
    if (total > maxDecompressedBytes) {
      throw new Error(
        "3MF: el archivo descomprimido supera el máximo permitido.",
      );
    }
  }
  const names = Object.keys(zip);
  const rootPath = names.find((k) => /^3D\/[^/]*\.model$/.test(k));
  if (!rootPath)
    throw new Error("3MF: no se encontró el modelo raíz (3D/*.model).");
  const dec = new TextDecoder();
  const partCache = new Map<string, RawPart>();
  const getPart = (p: string): RawPart => {
    let part = partCache.get(p);
    if (!part) {
      const raw = zip[p];
      if (!raw) throw new Error(`3MF: falta la parte externa ${p}.`);
      part = parsePart(dec.decode(raw), { maxTris });
      partCache.set(p, part);
    }
    return part;
  };

  const out: ParsedMesh[] = [];
  const usedNames = new Map<string, number>();
  const uniqueName = (label: string): string => {
    const base = `${baseName} » ${label}`;
    const n = usedNames.get(base) ?? 0;
    usedNames.set(base, n + 1);
    return n === 0 ? base : `${base} #${n + 1}`;
  };

  const collect = (
    partPath: string,
    objectId: string,
    acc: THREE.Matrix4,
    depth: number,
  ): void => {
    if (depth > 32)
      throw new Error("3MF: referencias circulares o demasiado profundas.");
    const part = getPart(partPath);
    const obj = part.objects.get(objectId);
    if (!obj)
      throw new Error(`3MF: objeto id=${objectId} inexistente en ${partPath}.`);
    if (obj.mesh) {
      const mat = acc.clone();
      if (part.unitScale !== 1) {
        mat.multiply(
          new THREE.Matrix4().makeScale(
            part.unitScale,
            part.unitScale,
            part.unitScale,
          ),
        );
      }
      const n = obj.mesh.verts.length / 3;
      const baked = new Float32Array(obj.mesh.verts.length);
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        v.set(
          obj.mesh.verts[i * 3],
          obj.mesh.verts[i * 3 + 1],
          obj.mesh.verts[i * 3 + 2],
        );
        v.applyMatrix4(mat);
        baked[i * 3] = v.x;
        baked[i * 3 + 1] = v.y;
        baked[i * 3 + 2] = v.z;
      }
      out.push({
        name: uniqueName(obj.name?.trim() || `objeto ${objectId}`),
        positions: baked,
        index: new Uint32Array(obj.mesh.tris),
      });
      return;
    }
    for (const c of obj.components) {
      const childPath = c.path
        ? normZipPath(c.path, dirOf(partPath))
        : partPath;
      collect(childPath, c.objectId, acc.clone().multiply(c.matrix), depth + 1);
    }
  };

  const root = getPart(rootPath);
  if (root.build.length === 0)
    throw new Error("3MF: el plato (build) no contiene piezas.");
  if (root.build.length > maxPieces) {
    throw new Error(
      `3MF: demasiadas piezas (${root.build.length}, máximo ${maxPieces}).`,
    );
  }
  for (const item of root.build) {
    collect(rootPath, item.objectId, item.matrix.clone(), 0);
  }
  return out;
}

// Persistencia de sesión: recupera el trabajo tras un cierre inesperado.
//
// `localStorage` (≈5 MB) no sirve para mallas; se usa IndexedDB, que acepta
// los `Float32Array` por clon estructurado sin serializar. Se guarda la
// instantánea del historial (geometría + selección + transformadas), no el
// historial entero: al arrancar se vuelve al último estado, no a 30 pasos.
// Todo fallo (cuota, modo privado, sin IndexedDB) es silencioso: la app sigue
// funcionando sin recuperación.

import type { SceneSnapshot } from "./history.svelte.js";

const DB = "mesh-slicer";
const STORE = "sessions";
const KEY = "current";
const VERSION = 1;

/** No persistir escenas gigantes: el guardado bloquearía el arranque. */
export const MAX_PERSIST_BYTES = 400 * 1024 * 1024;

interface StoredSession {
  v: number;
  savedAt: number;
  snapshot: SceneSnapshot;
}

/** Tamaño aproximado de la instantánea (para el tope, sin recorrerla dos veces). */
export function estimateSnapshotBytes(snap: SceneSnapshot): number {
  let n = 0;
  for (const p of snap) {
    n += p.positions.length * 4 + (p.index?.length ?? 0) * 4;
    n += p.selected.length * 8;
  }
  return n;
}

/** Valida lo leído del almacén antes de entregarlo al motor (datos ajenos). */
export function isValidSnapshot(v: unknown): v is SceneSnapshot {
  if (!Array.isArray(v)) return false;
  return v.every(
    (p) =>
      p &&
      typeof p.id === "string" &&
      typeof p.name === "string" &&
      p.positions instanceof Float32Array &&
      (p.index === null || p.index instanceof Uint32Array) &&
      Array.isArray(p.selected),
  );
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("sin IndexedDB"));
      return;
    }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("open fallido"));
  });
}

/** Guarda el estado actual (best-effort: nunca lanza). */
export async function saveSession(snap: SceneSnapshot): Promise<boolean> {
  try {
    if (estimateSnapshotBytes(snap) > MAX_PERSIST_BYTES) return false;
    const db = await openDb();
    try {
      const stored: StoredSession = {
        v: VERSION,
        savedAt: Date.now(),
        snapshot: snap,
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(stored, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("put fallido"));
      });
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

/** Lee el último estado guardado (`null` si no hay nada válido). */
export async function loadSession(): Promise<SceneSnapshot | null> {
  try {
    const db = await openDb();
    try {
      const stored = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("get fallido"));
      });
      const s = stored as Partial<StoredSession> | undefined;
      if (!s || s.v !== VERSION || !isValidSnapshot(s.snapshot)) return null;
      return s.snapshot.length > 0 ? s.snapshot : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

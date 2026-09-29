// Historial Deshacer/Rehacer con instantáneas de piezas.
// Las instantáneas clonan posiciones + índice + transformaciones + selección
// (máx. 30 pasos). Cada entrada lleva etiqueta para el desplegable de historial.

import * as THREE from "three";
/**
 * Lo único que el historial necesita del motor: leer el estado actual y
 * restaurarlo. Se declara como interfaz mínima en vez de como `ThreeEngine`
 * para poder ejercitarlo con un doble en los tests sin montar un WebGL, y
 * deja claro que el historial NO depende del motor.
 */
export interface SnapshotHost {
  takeSnapshot(): SceneSnapshot;
  /** Devuelve `void` a propósito: quien llama solo quiere que se aplique. */
  restoreSnapshot(snapshot: SceneSnapshot): void;
}

export interface PieceSnapshot {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  positions: Float32Array;
  index: Uint32Array | null;
  /** Caras seleccionadas (se restauran con la instantánea). */
  selected: number[];
}

export interface HistoryEntry {
  /** Describe la acción que siguió al punto guardado (lo que se deshace). */
  label: string;
  snapshot: SceneSnapshot;
}

export type SceneSnapshot = PieceSnapshot[];

const MAX_STEPS = 30;

class History {
  undoStack: HistoryEntry[] = $state([]);
  redoStack: HistoryEntry[] = $state([]);
  canUndo = $derived(this.undoStack.length > 0);
  canRedo = $derived(this.redoStack.length > 0);

  /** Guarda el estado previo a `label` como nuevo punto (ramifica: vacía rehacer). */
  pushSnapshot(snapshot: SceneSnapshot, label: string): HistoryEntry {
    const entry = { label, snapshot };
    this.undoStack.push(entry);
    if (this.undoStack.length > MAX_STEPS) this.undoStack.shift();
    this.redoStack = [];
    return entry;
  }

  checkpoint(engine: SnapshotHost, label = "Acción"): HistoryEntry {
    return this.pushSnapshot(engine.takeSnapshot(), label);
  }

  /**
   * Revoca un checkpoint cuya operación no cambió nada (fallo, o «nada que
   * separar»): evita pasos fantasma que deshacen al mismo estado.
   * Solo retira la entrada si sigue en la pila (un undo intermedio la habría
   * consumido y entonces no hay nada que revocar).
   */
  abandon(entry: HistoryEntry): boolean {
    const i = this.undoStack.indexOf(entry);
    if (i < 0) return false;
    this.undoStack.splice(i, 1);
    return true;
  }

  undo(engine: SnapshotHost): string | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push({
      label: entry.label,
      snapshot: engine.takeSnapshot(),
    });
    engine.restoreSnapshot(entry.snapshot);
    return entry.label;
  }

  redo(engine: SnapshotHost): string | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push({
      label: entry.label,
      snapshot: engine.takeSnapshot(),
    });
    engine.restoreSnapshot(entry.snapshot);
    return entry.label;
  }

  /**
   * Deshace hasta dejar vigente el estado guardado en `undoStack[index]`
   * (tantos Deshacer como sea necesario). Devuelve pasos y etiqueta destino.
   */
  undoTo(
    engine: SnapshotHost,
    index: number,
  ): { steps: number; label: string } | null {
    if (!Number.isInteger(index) || index < 0 || index >= this.undoStack.length)
      return null;
    const label = this.undoStack[index].label;
    const n = this.undoStack.length - index;
    for (let k = 0; k < n; k++) this.undo(engine);
    return { steps: n, label };
  }

  /** Rehace hasta dejar vigente el estado guardado en `redoStack[index]`. */
  redoTo(
    engine: SnapshotHost,
    index: number,
  ): { steps: number; label: string } | null {
    if (!Number.isInteger(index) || index < 0 || index >= this.redoStack.length)
      return null;
    const label = this.redoStack[index].label;
    const n = this.redoStack.length - index;
    for (let k = 0; k < n; k++) this.redo(engine);
    return { steps: n, label };
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }
}

export function snapshotPiece(
  id: string,
  name: string,
  color: string,
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
  selected: number[] = [],
): PieceSnapshot {
  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
  return {
    id,
    name,
    color,
    visible: mesh.visible,
    position: [mesh.position.x, mesh.position.y, mesh.position.z],
    quaternion: [
      mesh.quaternion.x,
      mesh.quaternion.y,
      mesh.quaternion.z,
      mesh.quaternion.w,
    ],
    scale: [mesh.scale.x, mesh.scale.y, mesh.scale.z],
    positions: new Float32Array(pos.array),
    index: mesh.geometry.index
      ? new Uint32Array(mesh.geometry.index.array)
      : null,
    selected: [...selected],
  };
}

export const history = new History();

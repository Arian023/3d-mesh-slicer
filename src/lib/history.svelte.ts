// Fase 5: historial Deshacer/Rehacer con instantáneas de piezas.
// Las instantáneas clonan posiciones + índice + transformaciones (máx. 30 pasos).

import * as THREE from 'three';
import type { ThreeEngine } from './three/engine.js';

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
}

export type SceneSnapshot = PieceSnapshot[];

const MAX_STEPS = 30;

class History {
  undoStack: SceneSnapshot[] = $state([]);
  redoStack: SceneSnapshot[] = $state([]);
  canUndo = $derived(this.undoStack.length > 0);
  canRedo = $derived(this.redoStack.length > 0);

  checkpoint(engine: ThreeEngine) {
    this.undoStack.push(engine.takeSnapshot());
    if (this.undoStack.length > MAX_STEPS) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(engine: ThreeEngine): boolean {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    this.redoStack.push(engine.takeSnapshot());
    engine.restoreSnapshot(snap);
    return true;
  }

  redo(engine: ThreeEngine): boolean {
    const snap = this.redoStack.pop();
    if (!snap) return false;
    this.undoStack.push(engine.takeSnapshot());
    engine.restoreSnapshot(snap);
    return true;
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
): PieceSnapshot {
  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
  return {
    id,
    name,
    color,
    visible: mesh.visible,
    position: [mesh.position.x, mesh.position.y, mesh.position.z],
    quaternion: [mesh.quaternion.x, mesh.quaternion.y, mesh.quaternion.z, mesh.quaternion.w],
    scale: [mesh.scale.x, mesh.scale.y, mesh.scale.z],
    positions: new Float32Array(pos.array),
    index: mesh.geometry.index ? new Uint32Array(mesh.geometry.index.array) : null,
  };
}

export const history = new History();

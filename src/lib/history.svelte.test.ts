// Historial de Deshacer/Rehacer con instantáneas de piezas.
//
// Lo que se comprueba aquí son las trampas que hicieron que el historial
// «pareciera funcionar»: publicaba pasos vacíos, perdía la selección al
// deshacer y aceptaba índices fuera de rango.

import { beforeEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  history,
  snapshotPiece,
  type SceneSnapshot,
  type SnapshotHost,
} from "./history.svelte.js";
import { weldGeometry } from "./three/weld.js";

/**
 * Doble del motor: implementa solo `SnapshotHost`. El historial no depende de
 * nada más (ni de WebGL, ni de la escena), y esto lo deja demostrado.
 */
class FakeEngine implements SnapshotHost {
  snapshot: SceneSnapshot = [];
  takeSnapshot(): SceneSnapshot {
    return this.snapshot;
  }
  restoreSnapshot(s: SceneSnapshot): void {
    this.snapshot = s;
  }
}

function boxGeometry(size = 10) {
  const g = new THREE.BoxGeometry(size, size, size);
  const w = weldGeometry(g, { computeNormals: false });
  g.dispose();
  return w;
}

/** Pieza de prueba con la geometría y la selección que se le pidan. */
function piece(id: string, selected: number[] = [], size = 10) {
  const mesh = new THREE.Mesh(
    boxGeometry(size),
    new THREE.MeshStandardMaterial(),
  );
  mesh.position.set(1, 2, 3);
  return snapshotPiece(id, `${id}.stl`, "#ff0000", mesh, selected);
}

describe("history: deshacer y rehacer", () => {
  let engine: FakeEngine;

  beforeEach(() => {
    history.clear();
    engine = new FakeEngine();
  });

  it("undo devuelve la etiqueta y restaura la instantánea", () => {
    const antes = [piece("pieza-1")];
    const despues = [piece("pieza-1", [0, 1, 2])];
    engine.snapshot = antes;
    history.pushSnapshot(antes, "Pintar región");
    engine.snapshot = despues;

    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);

    const label = history.undo(engine);
    expect(label).toBe("Pintar región");
    expect(engine.snapshot).toBe(antes);
    // Y se puede volver atrás: el estado actual se guarda en la pila de rehacer.
    expect(history.canRedo).toBe(true);
  });

  it("redo vuelve al estado posterior", () => {
    const antes = [piece("pieza-1")];
    const despues = [piece("pieza-1", [0, 1, 2])];
    engine.snapshot = antes;
    history.pushSnapshot(antes, "Pintar");
    engine.snapshot = despues;
    history.undo(engine);

    expect(history.redo(engine)).toBe("Pintar");
    expect(engine.snapshot).toBe(despues);
  });

  it("undo sin historial no hace nada y no rompe", () => {
    expect(history.canUndo).toBe(false);
    expect(history.undo(engine)).toBeNull();
    expect(history.redo(engine)).toBeNull();
  });

  it("un paso nuevo borra la pila de rehacer (ramifica)", () => {
    // Si no se borrara, un «Rehacer» llevaría a un futuro que ya no existe.
    engine.snapshot = [piece("pieza-1")];
    history.pushSnapshot([piece("pieza-1")], "A");
    engine.snapshot = [piece("pieza-1", [0])];
    history.undo(engine);
    expect(history.canRedo).toBe(true);

    history.pushSnapshot([piece("pieza-1", [1])], "B");
    expect(history.canRedo).toBe(false);
  });

  it("deshace en orden inverso y se agota sin reventar", () => {
    // La etiqueta de una entrada describe la acción que SIGUE al punto
    // guardado, así que el primer deshacer devuelve la más reciente: es lo que
    // el desplegable muestra arriba del todo.
    history.pushSnapshot([piece("pieza-1")], "A");
    history.pushSnapshot([piece("pieza-1", [0])], "B");
    expect(history.undo(engine)).toBe("B");
    expect(history.undo(engine)).toBe("A");
    expect(history.undo(engine)).toBeNull();
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
  });
});

describe("history: saltos a un punto (el desplegable del topbar)", () => {
  let engine: FakeEngine;

  beforeEach(() => {
    history.clear();
    engine = new FakeEngine();
    // 4 puntos: 0, 1, 2, 3.
    for (const sel of [[], [0], [0, 1], [0, 1, 2]]) {
      history.pushSnapshot([piece("pieza-1", sel)], "Pintar");
    }
  });

  it("undoTo(index) deshace los pasos necesarios", () => {
    // Del estado actual (tras 4 pasos) al punto 1: 3 pasos hacia atrás.
    const r = history.undoTo(engine, 1);
    expect(r).not.toBeNull();
    expect(r!.steps).toBe(3);
    expect(r!.label).toBe("Pintar");
    expect(history.undoStack).toHaveLength(1);
  });

  it("redoTo(index) rehace los pasos necesarios", () => {
    // undoTo(0) deshace los 4 pasos: la pila de rehacer queda con 4 entradas.
    history.undoTo(engine, 0);
    expect(history.redoStack).toHaveLength(4);
    const r = history.redoTo(engine, 1);
    expect(r).not.toBeNull();
    // redoStack[0] es el estado más cercano al actual, así que llegar a la
    // entrada 1 rehace 3 pasos (4 - 1).
    expect(r!.steps).toBe(3);
    expect(history.redoStack).toHaveLength(1);
  });

  it("un índice fuera de rango devuelve null y no toca nada", () => {
    // El desplegable manda lo que le dé; si el índice no existe, el historial
    // tiene que ignorarlo en vez de deshacer de más.
    const antes = history.undoStack.length;
    expect(history.undoTo(engine, -1)).toBeNull();
    expect(history.undoTo(engine, 99)).toBeNull();
    expect(history.undoTo(engine, 1.5)).toBeNull();
    expect(history.redoTo(engine, -1)).toBeNull();
    expect(history.undoStack).toHaveLength(antes);
  });
});

describe("history: tope de pasos", () => {
  it("no crece sin límite (MAX_STEPS = 30)", () => {
    // Sin tope, un usuario que trabaja media hora acumularía cientos de
    // instantáneas con la geometría completa: cientos de MB.
    history.clear();
    for (let i = 0; i < 50; i++) {
      history.pushSnapshot([piece("pieza-1", [i])], `Paso ${i}`);
    }
    expect(history.undoStack).toHaveLength(30);
    // Se conservan los ÚLTIMOS 30, no los primeros.
    expect(history.undoStack[0].label).toBe("Paso 20");
    expect(history.undoStack[29].label).toBe("Paso 49");
  });
});

describe("history: revocar checkpoints vacíos", () => {
  let engine: FakeEngine;

  beforeEach(() => {
    history.clear();
    engine = new FakeEngine();
  });

  it("abandon retira el paso si la operación falló", () => {
    history.clear();
    const a = history.pushSnapshot([piece("pieza-1")], "Corte por plano");
    expect(history.undoStack).toHaveLength(1);
    expect(history.abandon(a)).toBe(true);
    expect(history.undoStack).toHaveLength(0);
    expect(history.canUndo).toBe(false);
  });

  it("abandon no toca nada si la entrada ya se consumió", () => {
    history.clear();
    history.pushSnapshot([piece("pieza-1")], "A");
    const b = history.pushSnapshot([piece("pieza-1")], "B");
    history.undo(engine);
    // B pasó a redo: abandonarla en undo es un no-op seguro.
    expect(history.abandon(b)).toBe(false);
    expect(history.undoStack).toHaveLength(1);
  });

  it("abandon solo retira su propia entrada", () => {
    history.clear();
    history.pushSnapshot([piece("pieza-1")], "A");
    const b = history.pushSnapshot([piece("pieza-1")], "B");
    expect(history.abandon(b)).toBe(true);
    expect(history.undoStack.map((e) => e.label)).toEqual(["A"]);
  });
});

describe("history: las instantáneas conservan la selección", () => {
  let engine: FakeEngine;

  beforeEach(() => {
    history.clear();
    engine = new FakeEngine();
  });

  it("snapshotPiece guarda la selección y la transformada", () => {
    // Antes de arreglarlo, la selección se perdía al deshacer: el usuario
    // deshecho un corte y se encontraba la pieza sin nada pintado.
    const snap = piece("pieza-1", [3, 7, 11]);
    expect(snap.selected).toEqual([3, 7, 11]);
    expect(snap.position).toEqual([1, 2, 3]);
    expect(snap.name).toBe("pieza-1.stl");
  });

  it("deshacer y rehacer devuelven la selección exacta", () => {
    const sinPintar = [piece("pieza-1")];
    const pintado = [piece("pieza-1", [0, 1, 2, 3])];
    engine.snapshot = sinPintar;
    history.pushSnapshot(sinPintar, "Pintar 4 caras");
    engine.snapshot = pintado;
    history.undo(engine);
    expect(engine.snapshot[0].selected).toEqual([]);
    history.redo(engine);
    expect(engine.snapshot[0].selected).toEqual([0, 1, 2, 3]);
  });

  it("snapshotPiece copia el array de selección (no lo referencia)", () => {
    const seleccion = [1, 2, 3];
    const snap = piece("pieza-1", seleccion);
    seleccion.push(4);
    // Si compartiera el array, mutar el original corrompería la instantánea
    // guardada y elDeshacer volvería a un estado distinto del que se guardó.
    expect(snap.selected).toEqual([1, 2, 3]);
  });

  it("copia los buffers de la geometría", () => {
    const mesh = new THREE.Mesh(
      boxGeometry(10),
      new THREE.MeshStandardMaterial(),
    );
    const snap = snapshotPiece("p", "p.stl", "#fff", mesh, [0]);
    // Mutar la malla después de la instantánea no debe alterar lo guardado.
    mesh.geometry.attributes.position.array[0] = 999;
    expect(snap.positions[0]).not.toBe(999);
  });
});

describe("checkpoint", () => {
  it("guarda el estado actual del motor con la etiqueta dada", () => {
    history.clear();
    const engine = new FakeEngine();
    engine.snapshot = [piece("pieza-1", [0])];
    history.checkpoint(engine, "Mover pieza");
    expect(history.undoStack).toHaveLength(1);
    expect(history.undoStack[0].label).toBe("Mover pieza");
    expect(history.undoStack[0].snapshot).toBe(engine.snapshot);
  });

  it("usa «Acción» como etiqueta por defecto", () => {
    history.clear();
    const engine = new FakeEngine();
    engine.snapshot = [];
    history.checkpoint(engine);
    expect(history.undoStack[0].label).toBe("Acción");
  });
});

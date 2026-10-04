import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { ThreeEngine, type Piece } from "./engine.js";
import { SelectionManager, patchBVH } from "./selection.js";

describe("preview de extracción", () => {
  it("libera tapas y material al ocultar el preview, sin añadir una pieza", () => {
    const engine = fixture();
    const caps = new THREE.PlaneGeometry(2, 2);
    let geometryDisposed = false;
    let materialDisposed = false;
    caps.addEventListener("dispose", () => (geometryDisposed = true));
    engine.showExtractionPreview(caps);
    const preview = engine.extractionPreview!;
    preview.material.addEventListener(
      "dispose",
      () => (materialDisposed = true),
    );
    expect(engine.scene.children).toContain(preview);
    expect(engine.pieces.length).toBe(2);
    engine.showExtractionPreview(null);
    expect(engine.extractionPreview).toBeNull();
    expect(engine.scene.children).not.toContain(preview);
    expect(geometryDisposed).toBe(true);
    expect(materialDisposed).toBe(true);
    cleanup(engine);
  });
});

// Se ejercitan los métodos reales sin arrancar el renderer ni el bucle WebGL.
// TransformControls y las mallas sí son instancias reales de three.
function fixture() {
  patchBVH();
  const engine = Object.create(ThreeEngine.prototype) as ThreeEngine;
  engine.transform = new TransformControls(new THREE.PerspectiveCamera());
  engine.scene = new THREE.Scene();
  engine.events = { onPiecesChanged() {}, onStatus() {} };
  Object.defineProperty(engine, "selection", { value: new SelectionManager() });
  engine.pieces = ["primera", "segunda"].map((id): Piece => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(20, 20, 20),
      new THREE.MeshStandardMaterial(),
    );
    engine.scene.add(mesh);
    return { id, name: id, mesh, color: "#6750a4" };
  });
  engine.activePieceId = engine.pieces[0]!.id;
  engine.setTransformMode(null);
  return engine;
}

function cleanup(engine: ThreeEngine) {
  engine.transform.detach();
  for (const piece of engine.pieces) {
    engine.selection.forget(piece.mesh);
    piece.mesh.geometry.dispose();
    piece.mesh.material.dispose();
  }
}

describe("gizmo: sigue a la pieza activa", () => {
  it.each(["translate", "rotate", "scale"] as const)(
    "%s se engancha a la nueva pieza sin alternar la herramienta",
    (mode) => {
      const engine = fixture();
      engine.setTransformMode(mode);
      expect(engine.transform.object).toBe(engine.pieces[0]!.mesh);
      engine.setActivePiece("segunda");
      expect(engine.transform.object).toBe(engine.pieces[1]!.mesh);
      expect(engine.transform.mode).toBe(mode);
      engine.setActivePiece("primera");
      expect(engine.transform.object).toBe(engine.pieces[0]!.mesh);
      cleanup(engine);
    },
  );

  it("cambiar la pieza no activa una herramienta apagada", () => {
    const engine = fixture();
    engine.setTransformMode("rotate");
    engine.setTransformMode(null);
    engine.setActivePiece("segunda");
    expect(engine.transform.object).toBeUndefined();
    cleanup(engine);
  });

  it("sin pieza activa, desengancha el gizmo", () => {
    const engine = fixture();
    engine.setTransformMode("scale");
    engine.setActivePiece(null);
    expect(engine.transform.object).toBeUndefined();
    cleanup(engine);
  });

  it("eliminar la pieza activa engancha la siguiente con el mismo modo", () => {
    const engine = fixture();
    engine.setTransformMode("rotate");
    engine.removePiece("primera");
    expect(engine.activePieceId).toBe("segunda");
    expect(engine.transform.object).toBe(engine.pieces[0]!.mesh);
    expect(engine.transform.mode).toBe("rotate");
    cleanup(engine);
  });

  it("restaurar el historial reengancha el gizmo a la malla restaurada", () => {
    const engine = fixture();
    engine.setTransformMode("translate");
    const old = engine.transform.object;
    const snapshot = engine.takeSnapshot();
    engine.restoreSnapshot(snapshot);
    expect(engine.transform.object).not.toBe(old);
    expect(engine.transform.object).toBe(engine.pieces[0]!.mesh);
    expect(engine.transform.mode).toBe("translate");
    cleanup(engine);
  });

  it.each([null, "scale"] as const)(
    "añadir una pieza respeta la herramienta %s",
    async (mode) => {
      const engine = fixture();
      engine.setTransformMode(mode);
      const piece = await engine.addGeometry(
        new THREE.BoxGeometry(10, 10, 10),
        "nueva",
        "#6750a4",
      );
      expect(engine.activePieceId).toBe(piece.id);
      expect(engine.transform.object).toBe(mode ? piece.mesh : undefined);
      cleanup(engine);
    },
  );
});

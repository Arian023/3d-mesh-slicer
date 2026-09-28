// Modos de herramienta (transformar / selección) compartidos entre los botones
// del panel y los atajos de teclado: una sola implementación del toggle.
import {
  appState,
  type TransformMode,
  type SelectionMode,
} from "./stores.svelte.js";
import type { ThreeEngine } from "./three/engine.js";

export function setTransformMode(
  engine: ThreeEngine | null,
  mode: TransformMode,
) {
  appState.transformMode = mode;
  if (mode) {
    appState.selectionMode = null;
    // La pestaña sigue a la herramienta activa (Fase 6).
    appState.uiTab = "transform";
  }
  engine?.setTransformMode(mode);
}

export function setSelectionMode(
  engine: ThreeEngine | null,
  mode: SelectionMode,
) {
  appState.selectionMode = appState.selectionMode === mode ? null : mode;
  if (appState.selectionMode) {
    appState.transformMode = null;
    appState.uiTab = "selection";
    engine?.setTransformMode(null);
  }
}

/** Desactiva cualquier modo (Escape): vuelve a orbitar sin pintar ni mover. */
export function clearModes(engine: ThreeEngine | null) {
  appState.transformMode = null;
  appState.selectionMode = null;
  engine?.setTransformMode(null);
}

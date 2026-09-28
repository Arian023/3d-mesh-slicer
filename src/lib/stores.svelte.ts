// Estado global de la app (Svelte 5 runes, módulo compartido).
// Fase 1: piezas + viewport + transform. Fases 2-5 extienden este estado.

export type TransformMode = "translate" | "rotate" | "scale" | null;

export interface PieceMeta {
  id: string;
  name: string;
  visible: boolean;
  color: string;
  triangleCount: number;
}

export type SelectionMode = "brush" | "region" | "lasso" | null;

/**
 * Pestaña activa del panel lateral (Fase 6). Solo se renderizan los controles
 * de la pestaña visible: el panel completo era demasiado alto y saturaba la
 * pantalla. El orden refleja el flujo de uso: colocar, seleccionar, cortar.
 */
export type UiTab = "transform" | "selection" | "cut";

class AppState {
  pieces: PieceMeta[] = $state([]);
  activePieceId: string | null = $state(null);
  transformMode: TransformMode = $state(null);
  isDraggingFile = $state(false);
  isLoadingModel = $state(false);
  statusMessage = $state("Arrastra un .stl/.3mf/.obj o usa Subir modelo");
  busy = $state(false);
  busyLabel = $state("");

  // Fase 2 (selección) — valores por defecto activos desde Fase 1 para la UI.
  selectionMode: SelectionMode = $state(null);
  brushSize = $state(12);
  regionAngle = $state(30);
  selectedCount = $state(0);

  // Fase 3-4 (corte) — parámetros del plano y encastre.
  planeAxis: "x" | "y" | "z" = $state("y");
  planeOffset = $state(0);
  clearance = $state(0.2);
  reliefDepth = $state(2);
  // Profundidad del corte por región («Aplicar corte», Fase 10) y sentido.
  cutDepth = $state(2);
  invertSide = $state(false);
  // «Junta»: pasadas de Suavizar por clic (Fase 7).
  smoothIterations = $state(1);

  // Pestaña activa del panel (Fase 6). Se ajusta sola al elegir una
  // herramienta, para que los controles visibles correspondan siempre a la
  // herramienta en uso.
  uiTab: UiTab = $state("transform");

  version = $state(0);

  touch() {
    this.version += 1;
  }
}

export const appState = new AppState();

// Valores por defecto de los sliders (para el botón ↺ / clic central).
export const DEFAULTS = {
  brushSize: 12,
  regionAngle: 30,
  planeOffset: 0,
  clearance: 0.2,
  reliefDepth: 2,
  cutDepth: 2,
  smoothIterations: 1,
} as const;

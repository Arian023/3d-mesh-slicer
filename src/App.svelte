<script lang="ts">
  import { onMount } from "svelte";
  import { Snackbar, LinearProgress, Button, Icon, snackbar } from "m3-svelte";
  import { delegate } from "tippy.js";
  import "tippy.js/dist/tippy.css";
  import iconUndo from "@ktibow/iconset-material-symbols/undo";
  import iconRedo from "@ktibow/iconset-material-symbols/redo";
  import iconUpload from "@ktibow/iconset-material-symbols/upload";
  import iconFit from "@ktibow/iconset-material-symbols/fit-screen";
  import iconCenter from "@ktibow/iconset-material-symbols/filter-center-focus";
  import iconExportActive from "@ktibow/iconset-material-symbols/download";
  import iconExportAll from "@ktibow/iconset-material-symbols/output";
  import iconInfo from "@ktibow/iconset-material-symbols/info";
  import icon3mf from "@ktibow/iconset-material-symbols/view-in-ar";
  import Viewport3D from "./components/Viewport3D.svelte";
  import ControlPanel from "./components/ControlPanel.svelte";
  import PieceList from "./components/PieceList.svelte";
  import { appState } from "./lib/stores.svelte.js";
  import { history } from "./lib/history.svelte.js";
  import {
    setTransformMode,
    setSelectionMode,
    clearModes,
  } from "./lib/modes.js";
  import { exportPiece, exportAll } from "./lib/three/export.js";
  import { export3mf } from "./lib/three/export3mf.js";
  import { hasSeenTour, startTour, isTourActive } from "./lib/tour.js";
  import type { ThreeEngine } from "./lib/three/engine.js";

  function attachTooltips(root: HTMLElement) {
    function moveTitle(element: Element) {
      if (!element.hasAttribute("title")) return;
      const title = element.getAttribute("title")?.trim();
      if (title) element.setAttribute("data-tippy-content", title);
      else element.removeAttribute("data-tippy-content");
      element.removeAttribute("title");
    }

    function moveTitles(node: Element) {
      moveTitle(node);
      node.querySelectorAll("[title]").forEach(moveTitle);
    }

    moveTitles(root);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          const element = record.target as Element;
          if (record.attributeName === "title") {
            moveTitle(element);
          } else {
            const instance = (
              element as Element & {
                _tippy?: { setContent: (content: string) => void };
              }
            )._tippy;
            instance?.setContent(
              element.getAttribute("data-tippy-content") ?? "",
            );
          }
        } else {
          record.addedNodes.forEach((node) => {
            if (node instanceof Element) moveTitles(node);
          });
        }
      }
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["title", "data-tippy-content"],
      childList: true,
      subtree: true,
    });

    const tooltips = delegate(root, {
      target: "[data-tippy-content]",
      content: (element) => element.getAttribute("data-tippy-content") ?? "",
      delay: 0,
      duration: 120,
      appendTo: () => document.body,
      theme: "slicer",
    });

    return () => {
      observer.disconnect();
      tooltips.destroy();
    };
  }

  let engine = $state<ThreeEngine | null>(null);
  let viewportRef = $state<{ openFileDialog: () => void } | null>(null);

  // Ancho ajustable del panel lateral (persistido).
  const SIDE_DEFAULT = 320;
  const SIDE_MIN = 240;
  const SIDE_MAX = 560;
  let sideWidth = $state(SIDE_DEFAULT);
  let splitStart = $state<{ x: number; w: number } | null>(null);

  function clampSide(w: number) {
    return Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(w)));
  }

  function onSplitDown(e: PointerEvent) {
    splitStart = { x: e.clientX, w: sideWidth };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onSplitMove(e: PointerEvent) {
    if (!splitStart) return;
    // El panel está a la derecha: arrastrar a la izquierda lo ensancha.
    sideWidth = clampSide(splitStart.w + (splitStart.x - e.clientX));
  }

  function onSplitUp() {
    splitStart = null;
  }

  function onSplitKey(e: KeyboardEvent) {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      sideWidth = clampSide(sideWidth + 8);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      sideWidth = clampSide(sideWidth - 8);
    } else if (e.key === "Home") {
      e.preventDefault();
      sideWidth = SIDE_DEFAULT;
    }
  }

  function undo() {
    if (!engine || !history.canUndo) return;
    const label = history.undo(engine);
    appState.statusMessage = label ? `Deshecho: ${label}` : "Deshecho";
  }

  function redo() {
    if (!engine || !history.canRedo) return;
    const label = history.redo(engine);
    appState.statusMessage = label ? `Rehecho: ${label}` : "Rehecho";
  }

  // Desplegable de historial (sutil): salta a un punto con Deshacer/Rehacer
  // múltiples. Tras saltar vuelve a mostrar el estado actual.
  let historySel = $state("current");

  function jumpHistory() {
    const v = historySel;
    historySel = "current";
    if (!engine || v === "current") return;
    const sep = v.lastIndexOf(":");
    const kind = v.slice(0, sep);
    const idx = Number(v.slice(sep + 1));
    if (!Number.isInteger(idx)) return;
    if (kind === "u") {
      const res = history.undoTo(engine, idx);
      if (res) {
        appState.statusMessage =
          res.steps === 1
            ? `Deshecho: ${res.label}`
            : `Deshecho ×${res.steps} hasta: ${res.label}`;
      }
    } else if (kind === "r") {
      const res = history.redoTo(engine, idx);
      if (res) {
        appState.statusMessage =
          res.steps === 1
            ? `Rehecho: ${res.label}`
            : `Rehecho ×${res.steps} hasta: ${res.label}`;
      }
    }
  }

  function frameActive() {
    const mesh = engine?.getActiveMesh();
    if (mesh && engine) engine.fitCameraToObject(mesh);
  }

  function centerPivot() {
    if (!engine?.getActiveMesh()) return;
    history.checkpoint(engine, "Centrar pívot");
    engine.centerPivot();
  }

  async function exportActive() {
    if (!engine) return;
    const id = engine.activePieceId ?? appState.activePieceId;
    if (!id) return;
    try {
      const filename = exportPiece(engine, id);
      appState.statusMessage = `Exportado ${filename}`;
      snackbar(`Exportado ${filename}`, undefined, true);
    } catch (err) {
      snackbar(
        `Exportación fallida: ${err instanceof Error ? err.message : err}`,
        undefined,
        true,
      );
    }
  }

  /** Exporta todo a un único 3MF conservando el color de cada pieza. */
  function exportAs3mf() {
    if (!engine) return;
    try {
      const filename = export3mf(engine);
      const n = engine.pieces.filter((p) => p.mesh.visible).length;
      appState.statusMessage = `Exportado ${filename} con ${n} pieza(s) y sus colores`;
      snackbar(`Exportado ${filename} con colores`, undefined, true);
    } catch (err) {
      snackbar(
        `Exportación 3MF fallida: ${err instanceof Error ? err.message : err}`,
        undefined,
        true,
      );
    }
  }

  async function exportEverything() {
    if (!engine || appState.busy) return;
    appState.busy = true;
    appState.busyLabel = "Exportando STL…";
    try {
      const names = await exportAll(engine);
      appState.statusMessage = `Exportadas ${names.length} piezas`;
      snackbar(`Exportadas ${names.length} piezas`, undefined, true);
    } catch (err) {
      snackbar(
        `Exportación fallida: ${err instanceof Error ? err.message : err}`,
        undefined,
        true,
      );
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }

  onMount(() => {
    try {
      const saved = Number(localStorage.getItem("mesh-slicer:side-width"));
      if (Number.isFinite(saved)) sideWidth = clampSide(saved);
    } catch {
      /* almacenamiento no disponible: se usa el ancho por defecto */
    }
    // Atajos: modos (letras estilo Blender/Photoshop + números), vista y
    // Ctrl/Cmd+O/S/E/M (importar / exportar todo / exportar activa / 3MF con
    // colores). Los botones muestran su atajo en el tooltip.
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable);
      if (typing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod) {
        const k = e.key.toLowerCase();
        if (k === "z" && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if (k === "y" || (k === "z" && e.shiftKey)) {
          e.preventDefault();
          redo();
        } else if (k === "o") {
          e.preventDefault();
          viewportRef?.openFileDialog();
        } else if (k === "s") {
          e.preventDefault();
          void exportEverything();
        } else if (k === "e") {
          e.preventDefault();
          exportActive();
        } else if (k === "m") {
          e.preventDefault();
          exportAs3mf();
        }
        return;
      }
      if (e.altKey) return;
      switch (e.key.toLowerCase()) {
        case "v":
        case "1":
          setTransformMode(
            engine,
            appState.transformMode === "translate" ? null : "translate",
          );
          break;
        case "r":
        case "2":
          setTransformMode(
            engine,
            appState.transformMode === "rotate" ? null : "rotate",
          );
          break;
        case "s":
        case "3":
          setTransformMode(
            engine,
            appState.transformMode === "scale" ? null : "scale",
          );
          break;
        case "b":
        case "4":
          setSelectionMode(
            engine,
            appState.selectionMode === "brush" ? null : "brush",
          );
          break;
        case "w":
        case "5":
          setSelectionMode(
            engine,
            appState.selectionMode === "region" ? null : "region",
          );
          break;
        case "l":
        case "6":
          setSelectionMode(
            engine,
            appState.selectionMode === "lasso" ? null : "lasso",
          );
          break;
        case "f":
          frameActive();
          break;
        case "c":
          centerPivot();
          break;
        case "h":
        case "?":
          if (!isTourActive()) startTour();
          break;
        case "escape":
          clearModes(engine);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    // Aviso al cerrar con trabajo dentro: solo si hay piezas (con la escena
    // limpia no hay nada que perder y el aviso sería ruido). La sesión se
    // guarda aparte (ver session.ts), esto es solo contra el cierre distraído.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (appState.pieces.length > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Tour de bienvenida: solo en la primera visita (persistido en
    // localStorage). Se reabre con el botón (?) o con H.
    const tourTimer = window.setTimeout(() => {
      if (!hasSeenTour() && !isTourActive()) startTour();
    }, 700);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.clearTimeout(tourTimer);
    };
  });

  // Persistir el ancho y reajustar el renderer (el motor solo escucha
  // `window.resize`, así que hay que avisarle tras cada cambio).
  function persistSideWidth() {
    try {
      localStorage.setItem("mesh-slicer:side-width", String(sideWidth));
    } catch {
      /* sin almacenamiento: el ajuste sigue funcionando en la sesión */
    }
    engine?.resize();
  }
  $effect(persistSideWidth);

  // Gancho solo-DEV para verificación por CDP (leer el estado de la UI desde
  // fuera: sliders, modo de selección, pestaña activa). En producción
  // (`vite build`) `import.meta.env.DEV` es false y no se expone.
  $effect(() => {
    if (import.meta.env.DEV) {
      (window as unknown as { __slicerStore?: typeof appState }).__slicerStore =
        appState;
    }
  });
</script>

<div class="app" {@attach attachTooltips}>
  <header class="topbar">
    <div class="brand">
      <span class="dot"></span>
      <div>
        <div class="title">3D Mesh Slicer</div>
        <div class="subtitle">
          Corte y encastre para impresión 3D · STL · 3MF · OBJ
        </div>
      </div>
    </div>
    <div class="top-actions left" data-tour="upload">
      <Button
        variant="filled"
        iconType="full"
        title="Subir modelo (Ctrl+O)"
        aria-label="Subir modelo"
        onclick={() => viewportRef?.openFileDialog()}
      >
        <Icon icon={iconUpload} />
      </Button>
      <Button
        variant="text"
        iconType="full"
        title="Encuadrar pieza activa (F)"
        aria-label="Encuadrar pieza activa"
        disabled={appState.pieces.length === 0}
        onclick={frameActive}
      >
        <Icon icon={iconFit} />
      </Button>
      <Button
        variant="text"
        iconType="full"
        title="Centrar pívot (C)"
        aria-label="Centrar pívot"
        disabled={appState.pieces.length === 0}
        onclick={centerPivot}
      >
        <Icon icon={iconCenter} />
      </Button>
    </div>
    <div class="top-actions">
      <!-- Historial: muestra el estado y permite saltar a un punto anterior
        o posterior (Deshacer/Rehacer múltiples). -->
      <select
        class="history-select"
        bind:value={historySel}
        onchange={jumpHistory}
        title="{appState.statusMessage} — clic para ver el historial"
        aria-label="Historial de acciones"
      >
        <option value="current">{appState.statusMessage}</option>
        <!-- Rehacer antes que Deshacer: coincide con la línea de tiempo
          (futuro disponible → presente → pasado). -->
        {#if history.redoStack.length > 0}
          <optgroup label="Rehacer hasta">
            {#each [...history.redoStack]
              .map((e, i) => ({ e, i }))
              .reverse() as { e, i } (i)}
              <option value="r:{i}">Rehacer: {e.label}</option>
            {/each}
          </optgroup>
        {/if}
        {#if history.undoStack.length > 0}
          <optgroup label="Deshacer hasta">
            {#each [...history.undoStack]
              .map((e, i) => ({ e, i }))
              .reverse() as { e, i } (i)}
              <option value="u:{i}">Deshacer: {e.label}</option>
            {/each}
          </optgroup>
        {/if}
      </select>
      <Button
        variant="text"
        iconType="full"
        title="Deshacer (Ctrl+Z)"
        aria-label="Deshacer"
        disabled={!history.canUndo}
        onclick={undo}
      >
        <Icon icon={iconUndo} />
      </Button>
      <Button
        variant="text"
        iconType="full"
        title="Rehacer (Ctrl+Y)"
        aria-label="Rehacer"
        disabled={!history.canRedo}
        onclick={redo}
      >
        <Icon icon={iconRedo} />
      </Button>
      <span class="divider" role="separator"></span>
      <span class="tour-anchor" data-tour="export">
        <Button
          variant="text"
          iconType="full"
          title="Exportar pieza activa (Ctrl+E)"
          aria-label="Exportar pieza activa"
          disabled={appState.pieces.length === 0 || appState.busy}
          onclick={() => exportActive()}
        >
          <Icon icon={iconExportActive} />
        </Button>
        <Button
          variant="text"
          iconType="full"
          title="Exportar todas las piezas (Ctrl+S)"
          aria-label="Exportar todas las piezas"
          disabled={appState.pieces.length === 0 || appState.busy}
          onclick={() => void exportEverything()}
        >
          <Icon icon={iconExportAll} />
        </Button>
        <Button
          variant="text"
          iconType="full"
          title="Exportar todo a un 3MF con los colores de cada pieza (Ctrl+M)"
          aria-label="Exportar a 3MF con colores"
          disabled={appState.pieces.length === 0 || appState.busy}
          onclick={() => exportAs3mf()}
        >
          <Icon icon={icon3mf} />
        </Button>
      </span>
      <span class="divider" role="separator"></span>
      <Button
        variant="text"
        iconType="full"
        title="Ayuda: mostrar el tour (H)"
        aria-label="Mostrar ayuda"
        onclick={() => startTour()}
      >
        <Icon icon={iconInfo} />
      </Button>
    </div>
  </header>

  {#if appState.busy}
    <div class="busy">
      <LinearProgress percent={50} title={appState.busyLabel || "Procesando"} />
    </div>
  {/if}

  <main class="layout" style:--side-w="{sideWidth}px">
    <div class="viewport-col">
      <Viewport3D bind:engine bind:this={viewportRef} />
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-valuenow={sideWidth}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      aria-label="Ajustar ancho del panel lateral"
      tabindex="0"
      title="Arrastra para ajustar · doble clic para restablecer"
      onpointerdown={onSplitDown}
      onpointermove={onSplitMove}
      onpointerup={onSplitUp}
      onpointercancel={onSplitUp}
      onkeydown={onSplitKey}
      ondblclick={() => (sideWidth = SIDE_DEFAULT)}
    >
      <span class="grip"></span>
    </div>
    <aside class="side-col">
      <ControlPanel {engine} />
      <PieceList {engine} />
    </aside>
  </main>
</div>

<Snackbar />

<style>
  :global(.tippy-box[data-theme~="slicer"]) {
    background: var(--m3c-inverse-surface);
    color: var(--m3c-inverse-on-surface);
    font-size: 0.78rem;
    line-height: 1.4;
    max-width: min(320px, calc(100vw - 16px)) !important;
  }
  :global(.tippy-box[data-theme~="slicer"] > .tippy-arrow) {
    color: var(--m3c-inverse-surface);
  }
  .app {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    gap: 0.75rem;
    padding: 0.75rem;
    box-sizing: border-box;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    background: var(--m3c-surface-container);
    border: 1px solid var(--m3c-outline-variant);
    border-radius: var(--m3-shape-large);
    padding: 0.6rem 1rem;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .dot {
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    background: var(--m3c-primary);
  }
  .title {
    font-weight: 700;
  }
  .subtitle {
    font-size: 0.8rem;
    opacity: 0.7;
  }
  .top-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem;
    margin-left: auto;
    min-width: 0;
    max-width: 100%;
    align-items: center;
  }
  /* El anclaje del tour necesita caja propia (driver.js mide su rectángulo):
     `display: contents` lo dejaría sin geometría y sin resaltado. */
  .tour-anchor {
    display: flex;
    align-items: center;
    gap: 0.1rem;
  }
  .top-actions.left {
    margin-left: 0;
  }
  .brand {
    min-width: 0;
  }
  .brand > div {
    min-width: 0;
  }
  .dot {
    flex-shrink: 0;
  }
  .divider {
    width: 1px;
    align-self: stretch;
    margin: 0.35rem 0.25rem;
    background: var(--m3c-outline-variant);
  }
  /* Historial sutil: parece texto de estado, pero despliega los puntos
     Deshacer/Rehacer. Vive junto a sus botones, anclado a la derecha. */
  .history-select {
    font-size: 0.85rem;
    color: var(--m3c-on-surface-variant);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--m3-shape-small);
    padding: 0.3rem 0.1rem 0.3rem 0.5rem;
    margin-right: 0.25rem;
    max-width: 16rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .history-select:hover {
    border-color: var(--m3c-outline-variant);
  }
  .history-select:focus-visible {
    outline: 2px solid var(--m3c-primary);
    outline-offset: 1px;
  }
  .busy {
    max-width: 560px;
  }
  .layout {
    flex: 1;
    display: flex;
    gap: 0.75rem;
    min-height: 0;
  }
  .viewport-col {
    flex: 1;
    display: flex;
    min-width: 0;
    min-height: 420px;
  }
  .side-col {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    overflow-y: auto;
    overflow-x: hidden;
    max-height: calc(100dvh - 120px);
    width: var(--side-w, 320px);
    flex: 0 0 auto;
    min-width: 0;
  }
  .splitter {
    flex: 0 0 auto;
    width: 12px;
    margin: 0 -2px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: col-resize;
    touch-action: none;
    border-radius: var(--m3-shape-small);
    align-self: stretch;
  }
  .splitter .grip {
    width: 4px;
    height: 48px;
    border-radius: var(--m3-shape-full);
    background: var(--m3c-outline-variant);
  }
  .splitter:hover .grip,
  .splitter:focus-visible .grip {
    background: var(--m3c-primary);
  }
  .splitter:focus-visible {
    outline: 2px solid var(--m3c-primary);
    outline-offset: -2px;
  }
  @media (max-width: 900px) {
    .layout {
      flex-direction: column;
    }
    .splitter {
      display: none;
    }
    .side-col {
      width: auto;
      max-height: none;
    }
  }
  @media (max-width: 1100px) {
    .top-actions:not(.left) {
      flex: 1 1 100%;
      justify-content: flex-end;
    }
    .history-select {
      flex: 1 1 0;
    }
  }
  @media (max-width: 700px) {
    .topbar {
      padding: 0.6rem;
      gap: 0.5rem;
    }
    .brand {
      flex: 1 1 100%;
    }
    .top-actions:not(.left) {
      justify-content: flex-start;
    }
    .history-select {
      order: -1;
      flex: 1 1 100%;
      max-width: 100%;
    }
    .subtitle {
      display: none;
    }
  }
</style>

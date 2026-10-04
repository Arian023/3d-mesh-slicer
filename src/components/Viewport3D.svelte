<script lang="ts">
  import { onMount } from "svelte";
  import { snackbar } from "m3-svelte";
  import { ThreeEngine } from "../lib/three/engine.js";
  import { triangleCount } from "../lib/three/engine.js";
  import { appState } from "../lib/stores.svelte.js";
  import { history } from "../lib/history.svelte.js";
  import type { SceneSnapshot } from "../lib/history.svelte.js";
  import { loadSession, saveSession } from "../lib/session.js";

  let {
    engine = $bindable<ThreeEngine | null>(null),
  }: { engine: ThreeEngine | null } = $props();

  let container: HTMLDivElement;
  let fileInput: HTMLInputElement;
  let lassoCanvas: HTMLCanvasElement;

  let painting = false;
  let altPressed = $state(false);
  let shiftPressed = $state(false);
  let pointerPressed = $state(false);
  let lassoErase = false;
  let cursor = $derived(
    appState.busy
      ? "wait"
      : appState.selectionMode && !shiftPressed
        ? altPressed
          ? "not-allowed"
          : "crosshair"
        : appState.transformMode === "rotate"
          ? "move"
          : appState.transformMode === "scale"
            ? "nwse-resize"
            : pointerPressed
              ? "grabbing"
              : "grab",
  );

  function modifiers(e: KeyboardEvent) {
    altPressed = e.altKey;
    shiftPressed = e.shiftKey;
  }
  let lassoPoints: Array<{ x: number; y: number }> = [];
  let lastSyncActive: string | null = null;
  // Trazo en curso: el estado previo solo entra al historial si el trazo
  // cambió la selección (evita clonar geometría por clics que no pintan).
  let pendingSel: { snap: SceneSnapshot; count: number; label: string } | null =
    null;

  function selGestureLabel(): string {
    if (appState.selectionMode === "region") return "Región";
    if (appState.selectionMode === "lasso") return "Lazo";
    return "Pincel";
  }

  // Persistencia best-effort (punto 5): guarda el estado 1,5 s después del
  // último cambio. El arranque restaura lo que haya, incluida la escena
  // vacía (así "limpiar" también persiste y no resucita piezas).
  let persistTimer = 0;

  function schedulePersist() {
    if (!engine) return;
    window.clearTimeout(persistTimer);
    persistTimer = window.setTimeout(() => {
      if (engine) void saveSession(engine.takeSnapshot());
    }, 1500);
  }

  function syncPieces() {
    if (!engine) return;
    appState.pieces = engine.pieces.map((p) => ({
      id: p.id,
      name: p.name,
      visible: p.mesh.visible,
      color: p.color,
      triangleCount: triangleCount(p.mesh.geometry),
    }));
    appState.activePieceId = engine.activePieceId;
    appState.selectedCount = engine.activePieceId
      ? engine.selection.countFor(
          engine.pieces.find((p) => p.id === engine!.activePieceId)!.mesh,
        )
      : 0;
    appState.touch();
    schedulePersist();
  }

  async function handleFiles(files: FileList | File[]) {
    if (!engine) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    // El punto de historial solo se publica si entró al menos una pieza: si
    // todo falla no hay nada que deshacer y el paso quedaría fantasma.
    const snap = engine.takeSnapshot();
    const before = engine.pieces.length;
    appState.isLoadingModel = true;
    try {
      for (const f of list) {
        try {
          await engine.loadModelFile(f);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          snackbar(`No se pudo cargar ${f.name}: ${msg}`, undefined, true);
        }
      }
      if (engine.pieces.length > before) {
        history.pushSnapshot(snap, "Importar modelo");
      }
      syncPieces();
    } finally {
      appState.isLoadingModel = false;
    }
  }

  function refreshCount() {
    if (!engine?.activePieceId) {
      appState.selectedCount = 0;
      return;
    }
    const p = engine.pieces.find((p) => p.id === engine!.activePieceId);
    appState.selectedCount = p ? engine.selection.countFor(p.mesh) : 0;
  }

  // --- Preview de hover (Fase 8) -------------------------------------------
  // Se calcula como mucho una vez por frame (rAF), no en cada pointermove:
  // un ratón genera cientos de eventos por segundo y `previewRegion` puede
  // costar decenas de ms (ver `bench-region-hover.mjs`).
  let hoverRaf = 0;
  let hoverEvent: PointerEvent | null = null;

  function scheduleHover(e: PointerEvent) {
    hoverEvent = e;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const ev = hoverEvent;
      hoverEvent = null;
      if (ev) applyHover(ev);
    });
  }

  function applyHover(e: PointerEvent) {
    if (!engine || appState.selectionMode !== "region") return;
    const mesh = engine.getActiveMesh();
    if (!mesh) return;
    const ndc = engine.ndcFromEvent(e);
    const faces = engine.selection.previewRegion(
      mesh,
      engine.camera,
      ndc,
      appState.regionAngle,
    );
    engine.selection.setHover(mesh, faces);
  }

  /** Quita el preview (al salir del visor, al pintar o al salir del modo). */
  function clearHover() {
    const mesh = engine?.getActiveMesh();
    if (mesh) engine!.selection.setHover(mesh, null);
  }

  function syncHoverMode() {
    if (appState.selectionMode !== "region") clearHover();
  }
  $effect(syncHoverMode);

  function paintAt(e: PointerEvent) {
    if (!engine || !appState.selectionMode) return;
    const mesh = engine.getActiveMesh();
    if (!mesh) return;
    const ndc = engine.ndcFromEvent(e);
    const erase = e.altKey;
    if (appState.selectionMode === "brush") {
      const r = engine.brushRadiusWorld(appState.brushSize / 60);
      engine.selection.brush(mesh, engine.camera, ndc, r, erase);
      refreshCount();
    } else if (
      appState.selectionMode === "region" &&
      e.type === "pointerdown"
    ) {
      engine.selection.region(
        mesh,
        engine.camera,
        ndc,
        appState.regionAngle,
        erase,
      );
      refreshCount();
    }
  }

  function drawLasso() {
    const ctx = lassoCanvas.getContext("2d");
    if (!ctx) return;
    const rect = lassoCanvas.getBoundingClientRect();
    lassoCanvas.width = rect.width;
    lassoCanvas.height = rect.height;
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (lassoPoints.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(lassoPoints[0].x, lassoPoints[0].y);
    for (const p of lassoPoints) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.strokeStyle = "#ff5a2a";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 90, 42, 0.08)";
    ctx.fill();
  }

  function canvasPos(e: PointerEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  onMount(() => {
    const eng = new ThreeEngine(container, {
      onPiecesChanged: syncPieces,
      onStatus: (msg) => (appState.statusMessage = msg),
    });
    engine = eng;
    // Gancho solo-DEV para verificación por CDP (posiciones, selección).
    // En producción (`vite build`) `import.meta.env.DEV` es false y no se expone.
    if (import.meta.env.DEV) {
      (window as unknown as { __slicerEngine?: ThreeEngine }).__slicerEngine =
        eng;
    }
    // Recuperación de sesión: si el navegador se cerró con trabajo dentro,
    // se restaura tal cual (geometría + selección). No entra al historial:
    // es el punto de partida, no una acción que deshacer.
    void loadSession().then((snap) => {
      if (!snap || !engine) return;
      try {
        engine.restoreSnapshot(snap);
        const mesh = engine.getActiveMesh();
        if (mesh) engine.fitCameraToObject(mesh);
        syncPieces();
        appState.statusMessage = "Sesión anterior recuperada";
        snackbar("Sesión anterior recuperada", undefined, true);
      } catch {
        /* instantánea ilegible: se arranca limpio */
      }
    });
    syncPieces();

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.types.includes("Files"))
        appState.isDraggingFile = true;
    };
    const onDragLeave = () => (appState.isDraggingFile = false);
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      appState.isDraggingFile = false;
      if (e.dataTransfer?.files) await handleFiles(e.dataTransfer.files);
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerPressed = true;
      if (!engine || !appState.selectionMode) return;
      // Mayús + clic izquierdo = girar la cámara sin pintar. Sin esto, al
      // elegir una herramienta de selección el clic izquierdo queda
      //-secuestrado por la pintura y no hay forma de orbitar con el ratón
      // izquierdo (la rueda y el clic derecho sí siguen funcionando).
      if (e.shiftKey) return;
      if (e.button !== 0 || !e.target) return;
      const target = e.target as HTMLElement;
      if (target !== engine.renderer.domElement && target !== lassoCanvas)
        return;
      const mesh = engine.getActiveMesh();
      if (!mesh) return;
      engine.selection.ensure(mesh);
      // Al empezar a pintar, el preview deja de tener sentido.
      clearHover();
      pendingSel = {
        snap: engine.takeSnapshot(),
        count: engine.selection.countFor(mesh),
        label: selGestureLabel(),
      };
      painting = true;
      engine.orbit.enabled = false;
      engine.transform.detach();
      if (appState.selectionMode === "lasso") {
        lassoErase = e.altKey;
        lassoPoints = [canvasPos(e)];
        drawLasso();
        lassoCanvas.setPointerCapture(e.pointerId);
      } else {
        paintAt(e);
        (engine.renderer.domElement as HTMLElement).setPointerCapture(
          e.pointerId,
        );
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!engine) return;
      if (!painting) {
        // Preview de hover: solo en Región y sin pintar, para no gastar en el
        // navegador mientras el usuario orbita. `buttons` filtra el caso de
        // Mayús + arrastrar: con un botón pulsado la cámara se está moviendo y
        // el preview saltaría en cada fotograma.
        if (appState.selectionMode === "region" && e.buttons === 0) {
          scheduleHover(e);
        }
        return;
      }
      if (appState.selectionMode === "lasso") {
        lassoPoints.push(canvasPos(e));
        drawLasso();
      } else if (appState.selectionMode === "brush") {
        paintAt(e);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!painting || !engine) return;
      painting = false;
      engine.orbit.enabled = true;
      if (appState.selectionMode === "lasso" && lassoPoints.length > 2) {
        const mesh = engine.getActiveMesh();
        if (mesh) {
          lassoPoints.push(canvasPos(e));
          const rect = lassoCanvas.getBoundingClientRect();
          engine.selection.lasso(
            mesh,
            engine.camera,
            lassoPoints,
            rect,
            lassoErase,
          );
          refreshCount();
        }
        lassoPoints = [];
        drawLasso();
      }
      // Publicar el trazo en el historial solo si cambió la selección.
      if (pendingSel) {
        const mesh = engine.getActiveMesh();
        const now = mesh ? engine.selection.countFor(mesh) : pendingSel.count;
        if (now !== pendingSel.count) {
          history.pushSnapshot(pendingSel.snap, pendingSel.label);
          appState.statusMessage = `${pendingSel.label}: ${now.toLocaleString("es")} caras`;
        }
        pendingSel = null;
      }
      // Re-enganchar gizmo si había modo de transformación.
      if (appState.transformMode)
        engine.setTransformMode(appState.transformMode);
    };

    // Rueda con modificador = ajuste de la herramienta activa, sin mover la
    // cámara. Alt es el gesto de la herramienta de referencia; Shift se
    // conserva por compatibilidad con lo ya implementado. El parámetro que
    // cambia depende del modo (Fase 7):
    //   pincel → tamaño · región → sensibilidad (grados)
    //
    // OJO con `stopPropagation` y no solo `preventDefault`: OrbitControls
    // escucha la rueda en el <canvas>, que es un HIJO de `container`. Un
    // listener en la fase de burbuja del contenedor se ejecuta DESPUÉS que el
    // del canvas, así que la cámara ya había zoomeado y `preventDefault` no
    // arreglaba nada (reportado: «Alt+rueda cambia el pincel Y hace zoom»).
    // Registrado en fase de captura, el evento se detiene antes de llegar al
    // canvas.
    const onWheel = (e: WheelEvent) => {
      if (!(e.altKey || e.shiftKey)) return;
      const mode = appState.selectionMode;
      if (!mode) return;
      e.preventDefault();
      e.stopPropagation();
      const dir = e.deltaY < 0 ? 1 : -1;
      if (mode === "brush") {
        appState.brushSize = Math.min(
          60,
          Math.max(1, appState.brushSize + dir * 2),
        );
      } else if (mode === "region") {
        appState.regionAngle = Math.min(
          90,
          Math.max(5, appState.regionAngle + dir * 2),
        );
      }
      appState.touch();
    };

    // El preview se apaga al salir del puntero y al dejar de usar Región.
    const onPointerLeave = () => clearHover();

    container.addEventListener("dragover", onDragOver);
    container.addEventListener("dragleave", onDragLeave);
    container.addEventListener("drop", onDrop);
    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointerleave", onPointerLeave);
    // `capture: true` es lo que evita que OrbitControls también zoomee (ver el
    // comentario de onWheel). El `removeEventListener` de abajo tiene que
    // llevar las MISMAS opciones o no lo quita.
    const WHEEL_OPTS = { passive: false, capture: true } as const;
    container.addEventListener("wheel", onWheel, WHEEL_OPTS);

    const interval = setInterval(() => {
      if (!engine) return;
      if (appState.activePieceId !== lastSyncActive) {
        lastSyncActive = appState.activePieceId;
        engine.setActivePiece(appState.activePieceId);
        refreshCount();
      }
    }, 300);

    // Guardado al ocultar/cerrar: cubre el cierre antes de que salte el
    // debounce de `schedulePersist`. Best-effort (puede no completarse).
    const onPageHide = () => {
      if (engine) void saveSession(engine.takeSnapshot());
    };
    window.addEventListener("pagehide", onPageHide);

    return () => {
      clearInterval(interval);
      window.clearTimeout(persistTimer);
      window.removeEventListener("pagehide", onPageHide);
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      hoverEvent = null;
      container.removeEventListener("dragover", onDragOver);
      container.removeEventListener("dragleave", onDragLeave);
      container.removeEventListener("drop", onDrop);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointerleave", onPointerLeave);
      // Mismas opciones que en el addEventListener: si no, no lo quita y el
      // listener se queda capturing en un componente ya desmontado.
      container.removeEventListener("wheel", onWheel, WHEEL_OPTS);
      eng.dispose();
      engine = null;
    };
  });

  export function openFileDialog() {
    fileInput.click();
  }
</script>

<svelte:window
  onkeydown={modifiers}
  onkeyup={modifiers}
  onpointerup={() => (pointerPressed = false)}
  onblur={() => {
    altPressed = false;
    shiftPressed = false;
    pointerPressed = false;
  }}
/>

<div
  class="viewport-wrap"
  data-tour="viewport"
  {@attach (node) => {
    container = node;
  }}
  class:dragging={appState.isDraggingFile}
  style:--tool-cursor={cursor}
>
  <canvas
    class="lasso-layer"
    {@attach (node) => {
      lassoCanvas = node;
    }}
  ></canvas>
  {#if appState.isDraggingFile}
    <div class="drop-hint">Suelta el .stl, .3mf o .obj aquí</div>
  {/if}
  {#if appState.pieces.length === 0 && !appState.isDraggingFile}
    <div class="empty-hint">
      <p><strong>Sin modelo</strong></p>
      <p>Arrastra un .stl, .3mf o .obj, o pulsa “Subir modelo”.</p>
    </div>
  {/if}
  {#if appState.selectionMode}
    <div class="mode-hint">
      {appState.selectionMode === "brush"
        ? `Pincel ⌀ ${appState.brushSize}`
        : appState.selectionMode === "region"
          ? `Región ±${appState.regionAngle}° · el cursor previsualiza`
          : "Lazo · arrastra para encerrar"}
      · Alt = borrar · Alt+rueda = ajustar · Mayús+arrastrar = girar · {appState.selectedCount.toLocaleString(
        "es",
      )} caras
    </div>
  {/if}
</div>

<input
  {@attach (node) => {
    fileInput = node;
  }}
  type="file"
  accept=".stl,.3mf,.obj"
  multiple
  hidden
  onchange={(e) => {
    const t = e.currentTarget;
    if (t.files) void handleFiles(t.files);
    t.value = "";
  }}
/>

<style>
  .viewport-wrap {
    position: relative;
    flex: 1;
    min-height: 0;
    min-width: 0;
    background:
      radial-gradient(
        1200px 600px at 30% 10%,
        rgba(103, 80, 164, 0.14),
        transparent
      ),
      var(--m3c-surface-container-low);
    border-radius: var(--m3-shape-large);
    overflow: hidden;
    border: 1px solid var(--m3c-outline-variant);
  }
  .viewport-wrap :global(canvas:not(.lasso-layer)) {
    /* TransformControls escribe cursor:auto inline incluso estando desactivado. */
    cursor: var(--tool-cursor) !important;
    display: block;
    width: 100% !important;
    height: 100% !important;
  }
  .lasso-layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 2;
  }
  .dragging {
    outline: 2px dashed var(--m3c-primary);
    outline-offset: -8px;
  }
  .drop-hint,
  .empty-hint {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    pointer-events: none;
    text-align: center;
    z-index: 3;
  }
  .drop-hint {
    background: rgba(103, 80, 164, 0.12);
    font-size: 1.25rem;
    font-weight: 600;
  }
  .empty-hint {
    color: var(--m3c-on-surface-variant);
  }
  .empty-hint p {
    margin: 0;
  }
  .mode-hint {
    position: absolute;
    left: 0.75rem;
    bottom: 0.75rem;
    z-index: 3;
    font-size: 0.78rem;
    background: var(--m3c-secondary-container);
    color: var(--m3c-on-secondary-container);
    border-radius: var(--m3-shape-full);
    padding: 0.3rem 0.8rem;
    pointer-events: none;
  }
</style>

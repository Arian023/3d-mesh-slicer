<script lang="ts">
  // Panel lateral por pestañas (Fase 6). Solo se renderizan los controles de la
  // pestaña activa: el panel único anterior era demasiado alto y saturaba la
  // pantalla. El orden de las pestañas sigue el flujo de uso real:
  // colocar la pieza -> marcar la región -> cortarla.
  import {
    Button,
    ConnectedButtons,
    Card,
    LinearProgress,
    snackbar,
    Icon,
  } from "m3-svelte";
  import iconMove from "@ktibow/iconset-material-symbols/move";
  import iconRotate from "@ktibow/iconset-material-symbols/rotate-right";
  import iconScale from "@ktibow/iconset-material-symbols/expand";
  import iconBrush from "@ktibow/iconset-material-symbols/brush";
  import iconRegion from "@ktibow/iconset-material-symbols/select";
  import iconLasso from "@ktibow/iconset-material-symbols/gesture";
  import iconGrow from "@ktibow/iconset-material-symbols/add";
  import iconSmooth from "@ktibow/iconset-material-symbols/blur-on";
  import iconFill from "@ktibow/iconset-material-symbols/format-color-fill";
  import iconInvert from "@ktibow/iconset-material-symbols/invert-colors";
  import iconDeselect from "@ktibow/iconset-material-symbols/deselect";
  // `data_array`/`call_split` NO existen en este iconset (ver .ai/RULES.md);
  // `schema` es lo más cercano a "descomponer en partes".
  import iconSeparate from "@ktibow/iconset-material-symbols/schema";
  import SliderRow from "./SliderRow.svelte";
  import { appState, DEFAULTS, type UiTab } from "../lib/stores.svelte.js";
  import { setTransformMode, setSelectionMode } from "../lib/modes.js";
  import {
    splitActiveByPlane,
    createTenonJoint,
    separatePieces,
    extractPlug,
    splitThrough,
  } from "../lib/three/manifold.js";
  import { fitPlaneToFaces } from "../lib/three/manifold-core.js";
  import { closeSelectedSurface } from "../lib/three/selection-solid.js";
  import { history } from "../lib/history.svelte.js";
  import type { ThreeEngine } from "../lib/three/engine.js";

  let { engine }: { engine: ThreeEngine | null } = $props();
  let wholeRegion = $state(true);
  let previewKind = $state<"plane" | "extract">("extract");
  let extractionInfo = $state<{ volume: number; caps: number } | null>(null);
  let extractionError = $state("");
  const TRANSFORM_HELP =
    "Arrastra el gizmo en el visor. Pulsa de nuevo el botón o Escape para salir del modo.";
  const SELECTION_HELP =
    "Alt + clic resta selección; Alt + rueda ajusta la herramienta; Mayús + arrastrar gira la cámara sin pintar.";
  const CUT_HELP =
    "Pinta una franja que cruce la pieza para partirla en dos por un plano. Ver plano muestra el corte; no extrae la región completa.";
  const REGION_HELP =
    "Pinta toda la superficie de la parte, incluidos los lados y la cara posterior. Se cierran sus bordes de unión, sin recortar material detrás ni depender de la cámara. Las tapas amarillas muestran el cierre.";
  const PLUG_HELP =
    "Extrae una capa de la profundidad elegida bajo la superficie pintada. Es un relieve superficial: no separa automáticamente una parte completa.";
  const JOINT_HELP =
    "Pinta la zona del encastre para crear una espiga macho y su hueco hembra. La holgura deja juego entre las partes.";
  const SEPARATE_HELP =
    "Divide la pieza activa en sólidos independientes. Úsalo si el archivo contiene varias partes sueltas antes de cortarlas.";
  let extractionHint = $derived(wholeRegion ? REGION_HELP : PLUG_HELP);

  // Etiquetas cortas a propósito: con el panel en su ancho mínimo (240 px) cada
  // pestaña dispone de 53 px, y «Seleccionar» necesita 73 y se cortaba. Tres
  // verbos en paralelo además se leen mejor.
  const TABS: Array<{ id: UiTab; label: string; hint: string }> = [
    {
      id: "transform",
      label: "Mover",
      hint: "Transformar la pieza: mover, rotar y escalar",
    },
    {
      id: "selection",
      label: "Pintar",
      hint: "Seleccionar caras: pincel, región y lazo",
    },
    {
      id: "cut",
      label: "Cortar",
      hint: "Corte por plano, corte por región y encastres",
    },
  ];

  function resetSlider(key: keyof typeof DEFAULTS) {
    appState[key] = DEFAULTS[key];
  }

  // --- Vista previa del corte (Fase 11) -------------------------------------
  // Dibuja el plano o los cierres locales. Los booleanos siguen en el Worker.
  // Acotar el preview evita cerrar mallas muy grandes en el hilo de la UI.
  const MAX_EXTRACTION_PREVIEW_FACES = 20_000;
  let planeInfo = $state<{ area: number } | null>(null);

  function updateCutPreview() {
    if (!engine) return;
    engine.showExtractionPreview(null);
    extractionInfo = null;
    extractionError = "";
    const mesh = engine.getActiveMesh();
    if (
      !mesh ||
      appState.selectedCount === 0 ||
      appState.uiTab !== "cut" ||
      appState.busy
    ) {
      engine.showCutPlane(null, 0);
      planeInfo = null;
      return;
    }
    const data = engine.selection.data(mesh);
    if (!data || data.selected.size === 0) {
      engine.showCutPlane(null, 0);
      planeInfo = null;
      return;
    }
    if (previewKind === "extract" && wholeRegion) {
      engine.showCutPlane(null, 0);
      planeInfo = null;
      if (data.selected.size > MAX_EXTRACTION_PREVIEW_FACES) {
        extractionError =
          "Selección grande: los cierres se calculan al extraer, sin vista previa.";
        return;
      }
      try {
        const closed = closeSelectedSurface(
          mesh.geometry,
          data.selected,
          mesh.matrixWorld,
        );
        engine.showExtractionPreview(closed.caps);
        extractionInfo = {
          volume: closed.volume,
          caps: closed.capFaces.length,
        };
        closed.geometry.dispose();
      } catch (err) {
        extractionError = err instanceof Error ? err.message : String(err);
      }
      return;
    }
    if (previewKind !== "plane") {
      engine.showCutPlane(null, 0);
      planeInfo = null;
      return;
    }
    try {
      const plane = fitPlaneToFaces(
        mesh.geometry,
        data.selected,
        mesh.matrixWorld,
      );
      // El disco se dimensiona con la esfera envolvente, que abarque la pieza
      // sea cual sea la orientación del corte. Con la diagonal quedaba
      // enormes (escala 244 en una figura de 187 mm) y tapaba el modelo.
      mesh.geometry.computeBoundingSphere();
      const radio = mesh.geometry.boundingSphere?.radius ?? 1;
      engine.showCutPlane(plane, radio * 2);
      planeInfo = { area: plane.area };
    } catch {
      // Región degenerada (superficie cerrada, sin plano definido).
      engine.showCutPlane(null, 0);
      planeInfo = null;
    }
  }

  // Recalcular el plano cuando cambia la pestaña activa, el número de caras
  // seleccionadas o la pieza activa. Es un efecto y no un watcher de cada
  // mousemove: el plano solo depende de la región, no del puntero.
  function syncCutPreview() {
    // Se referencian para que el efecto se re-ejecute con estos cambios.
    void appState.uiTab;
    void appState.selectedCount;
    void appState.activePieceId;
    void appState.pieces.length;
    void appState.version;
    updateCutPreview();
  }
  $effect(syncCutPreview);

  /** Oculta el plano mientras hay una operación pesada en curso. */
  function hideBusyCutPreview() {
    if (appState.busy && engine) {
      engine.showCutPlane(null, 0);
      engine.showExtractionPreview(null);
    }
  }
  $effect(hideBusyCutPreview);

  function activeMesh() {
    return engine?.getActiveMesh() ?? null;
  }

  function refreshCount() {
    const mesh = activeMesh();
    appState.selectedCount = mesh ? engine!.selection.countFor(mesh) : 0;
  }

  function selOp(op: string) {
    const mesh = activeMesh();
    if (!mesh || !engine) return;
    const labels: Record<string, string> = {
      grow: "Expandir selección",
      smooth: "Suavizar selección",
      fill: "Rellenar selección",
      invert: "Invertir selección",
      clear: "Limpiar selección",
    };
    const before = engine.selection.countFor(mesh);
    const pre = engine.takeSnapshot();
    let n = 0;
    if (op === "grow") n = engine.selection.grow(mesh);
    if (op === "smooth")
      n = engine.selection.smooth(mesh, appState.smoothIterations);
    if (op === "fill") n = engine.selection.fill(mesh);
    if (op === "invert") n = engine.selection.invert(mesh);
    if (op === "clear") engine.selection.clear(mesh);
    refreshCount();
    if (engine.selection.countFor(mesh) !== before) {
      history.pushSnapshot(pre, labels[op] ?? op);
    }
    appState.statusMessage =
      op === "clear"
        ? "Selección limpiada"
        : `${op}: ${n.toLocaleString("es")} caras`;
  }

  async function createJoint() {
    if (!engine || appState.busy) return;
    const mark = history.checkpoint(engine, "Crear encastre");
    appState.busy = true;
    appState.busyLabel = "Preparando encastre…";
    try {
      const res = await createTenonJoint(
        engine,
        appState.reliefDepth,
        appState.clearance,
        (label) => (appState.busyLabel = label),
      );
      appState.statusMessage = `Encastre OK: ${res.pocketName} + ${res.pinName}`;
      snackbar("Encastre creado (macho + hembra)", undefined, true);
    } catch (err) {
      history.abandon(mark);
      const msg = err instanceof Error ? err.message : String(err);
      appState.statusMessage = `Encastre fallido: ${msg}`;
      snackbar(`Encastre fallido: ${msg}`, undefined, true);
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }

  /** «Aplicar corte»: parte la pieza en dos mitades por la zona pintada. */
  async function applyCut() {
    if (!engine || appState.busy) return;
    const mark = history.checkpoint(engine, "Aplicar corte");
    appState.busy = true;
    appState.busyLabel = "Midiendo la región…";
    try {
      const res = await splitThrough(engine, appState.clearance, (label) => {
        appState.busyLabel = label;
      });
      const lista = res.names
        .map((n, i) => `${n} (${res.tris[i]?.toLocaleString("es") ?? 0} tris)`)
        .join(" + ");
      appState.statusMessage =
        `Pieza partida en ${res.names.length}: ${lista}. ` +
        `Holgura ${res.kerf.toFixed(2)} mm · material perdido ${res.lostVolume.toFixed(1)} mm³.`;
      snackbar(`Pieza partida en ${res.names.length}`, undefined, true);
    } catch (err) {
      history.abandon(mark);
      const msg = err instanceof Error ? err.message : String(err);
      appState.statusMessage = `Corte fallido: ${msg}`;
      snackbar(`Corte fallido: ${msg}`, undefined, true);
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }

  /** «Extraer pieza»: saca un tapón poco profundo (ojos, detalles). */
  async function extract() {
    if (!engine || appState.busy) return;
    const mark = history.checkpoint(engine, "Extraer pieza");
    appState.busy = true;
    appState.busyLabel = "Midiendo la región…";
    try {
      const res = await extractPlug(
        engine,
        appState.cutDepth,
        appState.clearance,
        appState.invertSide,
        (label) => (appState.busyLabel = label),
        wholeRegion,
      );
      appState.statusMessage =
        `Extraído: ${res.plugName} (${res.trisPlug.toLocaleString("es")} tris, ` +
        `${res.volumePlug.toFixed(1)} mm³); queda ${res.bodyName} ` +
        `(${res.trisBody.toLocaleString("es")} tris). Área ${res.area.toFixed(1)} mm².`;
      snackbar("Pieza extraída: ya puedes moverla", undefined, true);
    } catch (err) {
      history.abandon(mark);
      const msg = err instanceof Error ? err.message : String(err);
      appState.statusMessage = `Extracción fallida: ${msg}`;
      snackbar(`Extracción fallida: ${msg}`, undefined, true);
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }

  async function separate() {
    if (!engine || appState.busy) return;
    const mark = history.checkpoint(engine, "Separar piezas");
    appState.busy = true;
    appState.busyLabel = "Analizando sólidos…";
    try {
      const res = await separatePieces(engine, (label) => {
        appState.busyLabel = label;
      });
      if (res.count <= 1) {
        // Nada cambió: revocar o Deshacer volvería al mismo estado.
        history.abandon(mark);
        appState.statusMessage = "La pieza ya era un único sólido.";
        snackbar(
          "Nada que separar: la pieza es un solo sólido",
          undefined,
          true,
        );
        return;
      }
      // Comprobación de integridad: separar no debe perder material.
      const drift =
        Math.abs(res.volumeAfter - res.volumeBefore) / res.volumeBefore;
      appState.statusMessage = `Separadas ${res.count} piezas (volumen ${(drift * 100).toFixed(3)}% de diferencia).`;
      snackbar(`Separadas ${res.count} piezas`, undefined, true);
    } catch (err) {
      history.abandon(mark);
      const msg = err instanceof Error ? err.message : String(err);
      appState.statusMessage = `No se pudo separar: ${msg}`;
      snackbar(`No se pudo separar: ${msg}`, undefined, true);
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }

  async function cutByPlane() {
    if (!engine || appState.busy) return;
    const mark = history.checkpoint(engine, "Corte por plano");
    appState.busy = true;
    appState.busyLabel = "Preparando corte…";
    try {
      const res = await splitActiveByPlane(
        engine,
        appState.planeAxis,
        appState.planeOffset,
        (label) => (appState.busyLabel = label),
      );
      appState.statusMessage =
        `Corte OK: ${res.nameA} (${res.trisA.toLocaleString("es")} tris) + ` +
        `${res.nameB} (${res.trisB.toLocaleString("es")} tris)`;
      snackbar("Corte por plano completado", undefined, true);
    } catch (err) {
      history.abandon(mark);
      const msg = err instanceof Error ? err.message : String(err);
      appState.statusMessage = `Corte fallido: ${msg}`;
      snackbar(`Corte fallido: ${msg}`, undefined, true);
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }
</script>

<Card variant="elevated">
  <div class="panel">
    <!-- Barra de pestañas. Cada botón abre su panel y, si la herramienta
      correspondiente está activa, se marca para que se vea dónde estás. -->
    <div class="tabs" role="tablist" aria-label="Herramientas">
      {#each TABS as tab (tab.id)}
        <button
          class="tab"
          class:active={appState.uiTab === tab.id}
          role="tab"
          aria-selected={appState.uiTab === tab.id}
          title={tab.hint}
          onclick={() => (appState.uiTab = tab.id)}
        >
          {tab.label}
          {#if tab.id === "transform" && appState.transformMode}
            <span class="dot" aria-hidden="true"></span>
          {:else if tab.id === "selection" && appState.selectionMode}
            <span class="dot" aria-hidden="true"></span>
          {/if}
        </button>
      {/each}
    </div>

    {#if appState.uiTab === "transform"}
      <!-- Botones toggle explícitos (sin el patrón label+checkbox de m3: el clic
        en un <label> dispara el onclick dos veces —el del label y el reenviado
        al checkbox— y el modo se activa y desactiva en el mismo clic). -->
      <div class="body" data-tour="transform">
        <ConnectedButtons>
          <Button
            variant={appState.transformMode === "translate"
              ? "filled"
              : "tonal"}
            square
            title={`Mover (V · 1). ${TRANSFORM_HELP}`}
            aria-label="Mover"
            aria-pressed={appState.transformMode === "translate"}
            onclick={() =>
              setTransformMode(
                engine,
                appState.transformMode === "translate" ? null : "translate",
              )}
          >
            <Icon icon={iconMove} />
          </Button>
          <Button
            variant={appState.transformMode === "rotate" ? "filled" : "tonal"}
            square
            title={`Rotar (R · 2). ${TRANSFORM_HELP}`}
            aria-label="Rotar"
            aria-pressed={appState.transformMode === "rotate"}
            onclick={() =>
              setTransformMode(
                engine,
                appState.transformMode === "rotate" ? null : "rotate",
              )}
          >
            <Icon icon={iconRotate} />
          </Button>
          <Button
            variant={appState.transformMode === "scale" ? "filled" : "tonal"}
            square
            title={`Escala (S · 3). ${TRANSFORM_HELP}`}
            aria-label="Escala"
            aria-pressed={appState.transformMode === "scale"}
            onclick={() =>
              setTransformMode(
                engine,
                appState.transformMode === "scale" ? null : "scale",
              )}
          >
            <Icon icon={iconScale} />
          </Button>
        </ConnectedButtons>

        <div class="row">
          <Button
            variant="text"
            title="Eliminar todas las piezas de la escena. Puedes deshacer esta acción."
            disabled={appState.pieces.length === 0}
            onclick={() => {
              if (engine) history.checkpoint(engine, "Limpiar escena");
              engine?.clear();
            }}
          >
            Limpiar escena
          </Button>
        </div>
      </div>
    {:else if appState.uiTab === "selection"}
      <div class="body" data-tour="selection">
        <div class="row">
          <span class="counter">
            {appState.selectedCount.toLocaleString("es")} caras seleccionadas
          </span>
        </div>
        <ConnectedButtons>
          <Button
            variant={appState.selectionMode === "brush" ? "filled" : "outlined"}
            square
            title={`Pincel (B · 4). Arrastra para pintar las caras bajo el pincel. ${SELECTION_HELP}`}
            aria-label="Pincel"
            aria-pressed={appState.selectionMode === "brush"}
            onclick={() =>
              setSelectionMode(
                engine,
                appState.selectionMode === "brush" ? null : "brush",
              )}
          >
            <Icon icon={iconBrush} />
          </Button>
          <Button
            variant={appState.selectionMode === "region"
              ? "filled"
              : "outlined"}
            square
            title={`Región (W · 5). Previsualiza y selecciona caras conectadas con orientación similar. ${SELECTION_HELP}`}
            aria-label="Región"
            aria-pressed={appState.selectionMode === "region"}
            onclick={() =>
              setSelectionMode(
                engine,
                appState.selectionMode === "region" ? null : "region",
              )}
          >
            <Icon icon={iconRegion} />
          </Button>
          <Button
            variant={appState.selectionMode === "lasso" ? "filled" : "outlined"}
            square
            title="Lazo (L · 6). Arrastra para encerrar caras; mantén Alt al iniciar para restar. Mayús + arrastrar gira la cámara sin pintar."
            aria-label="Lazo"
            aria-pressed={appState.selectionMode === "lasso"}
            onclick={() =>
              setSelectionMode(
                engine,
                appState.selectionMode === "lasso" ? null : "lasso",
              )}
          >
            <Icon icon={iconLasso} />
          </Button>
        </ConnectedButtons>

        <!-- Solo el slider de la herramienta activa: mostrar los tres a la vez
          era ruido, y el panel por pestañas existe justo para eso. -->
        {#if appState.selectionMode === "brush"}
          <SliderRow
            label="Tamaño pincel"
            hint="Ajusta el tamaño del pincel. También puedes usar Alt + rueda en el visor."
            bind:value={appState.brushSize}
            min={1}
            max={60}
            step={1}
            defaultValue={DEFAULTS.brushSize}
            onreset={() => resetSlider("brushSize")}
          />
        {:else if appState.selectionMode === "region"}
          <SliderRow
            label="Sensibilidad región"
            hint="Ángulo máximo respecto de la cara inicial. Un ángulo mayor selecciona una región más amplia. Alt + rueda también lo ajusta."
            bind:value={appState.regionAngle}
            min={5}
            max={90}
            step={1}
            defaultValue={DEFAULTS.regionAngle}
            format={(n) => `${n.toFixed(0)}°`}
            onreset={() => resetSlider("regionAngle")}
          />
        {/if}

        <!-- «Junta» solo tiene sentido si la selección no está vacía: sin caras
          seleccionadas Suavizar no hace nada. -->
        {#if appState.selectedCount > 0}
          <SliderRow
            label="Junta (Suavizar)"
            hint="Número de pasadas al suavizar los bordes de la selección. Cada pasada reduce una capa del borde."
            bind:value={appState.smoothIterations}
            min={1}
            max={10}
            step={1}
            defaultValue={DEFAULTS.smoothIterations}
            format={(n) => `${n.toFixed(0)}×`}
            onreset={() => resetSlider("smoothIterations")}
          />
        {/if}

        <div class="row">
          <Button
            variant="tonal"
            iconType="full"
            title="Expandir selección: añade una capa de caras vecinas al borde pintado."
            aria-label="Crear: expandir selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("grow")}
          >
            <Icon icon={iconGrow} />
          </Button>
          <Button
            variant="tonal"
            iconType="full"
            title="Suavizar bordes: reduce el borde de la selección según las pasadas elegidas en Junta."
            aria-label="Suavizar bordes de la selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("smooth")}
          >
            <Icon icon={iconSmooth} />
          </Button>
          <Button
            variant="tonal"
            iconType="full"
            title="Rellenar huecos: completa las zonas sin pintar encerradas por la selección."
            aria-label="Rellenar huecos de la selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("fill")}
          >
            <Icon icon={iconFill} />
          </Button>
          <Button
            variant="text"
            iconType="full"
            title="Invertir selección: intercambia las caras pintadas y las no pintadas."
            aria-label="Invertir selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("invert")}
          >
            <Icon icon={iconInvert} />
          </Button>
          <Button
            variant="text"
            iconType="full"
            title="Limpiar selección: quita todas las caras pintadas sin borrar la pieza."
            aria-label="Limpiar selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("clear")}
          >
            <Icon icon={iconDeselect} />
          </Button>
        </div>
      </div>
    {:else}
      <div class="body" data-tour="cut">
        <SliderRow
          label="Holgura"
          hint="Juego entre las partes, en milímetros. Retira material al cortar, extraer o crear el encastre; no agranda la pieza extraída."
          bind:value={appState.clearance}
          min={0}
          max={0.5}
          step={0.05}
          defaultValue={DEFAULTS.clearance}
          format={(n) => `${n.toFixed(2)} mm`}
          onreset={() => resetSlider("clearance")}
        />

        <div class="row label">Corte por plano</div>
        <ConnectedButtons>
          <Button
            variant="outlined"
            square
            label
            title="Corte por plano perpendicular al eje X."
          >
            <input
              type="radio"
              name="axis"
              checked={appState.planeAxis === "x"}
              onchange={() => (appState.planeAxis = "x")}
            />
            X
          </Button>
          <Button
            variant="outlined"
            square
            label
            title="Corte por plano perpendicular al eje Y."
          >
            <input
              type="radio"
              name="axis"
              checked={appState.planeAxis === "y"}
              onchange={() => (appState.planeAxis = "y")}
            />
            Y
          </Button>
          <Button
            variant="outlined"
            square
            label
            title="Corte por plano perpendicular al eje Z."
          >
            <input
              type="radio"
              name="axis"
              checked={appState.planeAxis === "z"}
              onchange={() => (appState.planeAxis = "z")}
            />
            Z
          </Button>
        </ConnectedButtons>
        <SliderRow
          label="Offset del plano"
          hint="Desplazamiento del plano sobre el eje elegido, en milímetros. El plano debe atravesar la pieza."
          bind:value={appState.planeOffset}
          min={-100}
          max={100}
          step={0.5}
          defaultValue={DEFAULTS.planeOffset}
          format={(n) => `${n.toFixed(1)} mm`}
          onreset={() => resetSlider("planeOffset")}
        />
        <div class="row">
          <Button
            variant="filled"
            disabled={appState.pieces.length === 0 || appState.busy}
            title="Parte la pieza activa con un plano perpendicular al eje elegido, en el desplazamiento indicado."
            onclick={() => void cutByPlane()}
          >
            {appState.busy ? "Cortando…" : "Cortar por plano"}
          </Button>
        </div>

        <div class="row label">Aplicar corte (partir en dos)</div>
        {#if planeInfo}
          <p class="hint plane-info">
            Plano ajustado a la zona pintada · área {planeInfo.area.toFixed(1)} mm²
          </p>
        {/if}
        <div class="row">
          <Button
            variant={previewKind === "plane" ? "tonal" : "outlined"}
            title="Muestra el plano ajustado a la selección con un disco cian, sin realizar el corte."
            aria-pressed={previewKind === "plane"}
            disabled={appState.selectedCount === 0 || appState.busy}
            onclick={() => (previewKind = "plane")}>Ver plano</Button
          >
          <Button
            variant="filled"
            disabled={appState.pieces.length === 0 ||
              appState.busy ||
              appState.selectedCount === 0}
            title={CUT_HELP}
            onclick={() => void applyCut()}
          >
            Aplicar corte
          </Button>
        </div>

        <div class="row label">Extraer pieza (zona pintada)</div>
        <div class="row">
          <Button
            variant={wholeRegion ? "tonal" : "outlined"}
            title={REGION_HELP}
            aria-pressed={wholeRegion}
            onclick={() => {
              wholeRegion = true;
              previewKind = "extract";
            }}>Región completa</Button
          >
          <Button
            variant={!wholeRegion ? "tonal" : "outlined"}
            title={PLUG_HELP}
            aria-pressed={!wholeRegion}
            onclick={() => {
              wholeRegion = false;
              previewKind = "extract";
            }}>Tapón superficial</Button
          >
        </div>
        {#if extractionInfo}
          <p class="hint">
            {extractionInfo.caps} cierres · volumen previsto {extractionInfo.volume.toFixed(
              1,
            )} mm³
          </p>
        {:else if extractionError}
          <p class="hint" role="status">{extractionError}</p>
        {/if}
        {#if !wholeRegion}
          <SliderRow
            label="Profundidad del tapón"
            hint="Grosor de la capa superficial que se extrae, en milímetros. No se usa en Región completa."
            bind:value={appState.cutDepth}
            min={0.5}
            max={20}
            step={0.5}
            defaultValue={DEFAULTS.cutDepth}
            format={(n) => `${n.toFixed(1)} mm`}
            onreset={() => resetSlider("cutDepth")}
          />
        {/if}
        <div class="row">
          <Button
            variant="tonal"
            disabled={appState.pieces.length === 0 ||
              appState.busy ||
              appState.selectedCount === 0}
            title={extractionHint}
            onclick={() => void extract()}
          >
            Extraer pieza
          </Button>
          <Button
            variant={appState.invertSide ? "tonal" : "outlined"}
            title="Cambia qué pieza conserva el nombre y el color originales"
            aria-pressed={appState.invertSide}
            onclick={() => (appState.invertSide = !appState.invertSide)}
          >
            Invertir lado
          </Button>
        </div>

        <div class="row label">Encastre macho-hembra</div>
        <SliderRow
          label="Relieve del encastre"
          hint="Profundidad del encastre macho-hembra, en milímetros. Pinta primero su zona en la pieza activa."
          bind:value={appState.reliefDepth}
          min={0}
          max={10}
          step={0.5}
          defaultValue={DEFAULTS.reliefDepth}
          format={(n) => `${n.toFixed(1)} mm`}
          onreset={() => resetSlider("reliefDepth")}
        />

        <div class="row">
          <Button
            variant="tonal"
            disabled={appState.pieces.length === 0 ||
              appState.busy ||
              appState.selectedCount === 0}
            title={JOINT_HELP}
            onclick={() => void createJoint()}
          >
            Crear encastre
          </Button>
        </div>

        <div class="row label">Reparar</div>
        <div class="row">
          <Button
            variant="outlined"
            iconType="left"
            disabled={appState.pieces.length === 0 || appState.busy}
            title={SEPARATE_HELP}
            onclick={() => void separate()}
          >
            <Icon icon={iconSeparate} />
            Separar piezas
          </Button>
        </div>
      </div>
    {/if}

    {#if appState.busy}
      <LinearProgress percent={50} title={appState.busyLabel || "Procesando"} />
      <div class="busy-label">{appState.busyLabel}</div>
    {/if}

    <div class="status">{appState.statusMessage}</div>
  </div>
</Card>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.75rem;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }
  /* Pestañas: tres botones que comparten el ancho. El `flex: 1` con
    `min-width: 0` evita que «Seleccionar» desborde en paneles estrechos. */
  .tabs {
    display: flex;
    gap: 0.25rem;
    background: var(--m3c-surface-container-highest);
    border-radius: var(--m3-shape-full);
    padding: 0.2rem;
  }
  .tab {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    padding: 0.45rem 0.3rem;
    border: none;
    border-radius: var(--m3-shape-full);
    background: transparent;
    color: var(--m3c-on-surface-variant);
    font: inherit;
    font-size: 0.82rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: background 120ms ease;
  }
  .tab:hover {
    background: color-mix(in srgb, var(--m3c-on-surface) 8%, transparent);
  }
  .tab.active {
    background: var(--m3c-secondary-container);
    color: var(--m3c-on-secondary-container);
  }
  .tab:focus-visible {
    outline: 2px solid var(--m3c-primary);
    outline-offset: 1px;
  }
  /* Punto de aviso: la pestaña tiene una herramienta activa detrás. */
  .dot {
    width: 0.4rem;
    height: 0.4rem;
    flex-shrink: 0;
    border-radius: 50%;
    background: var(--m3c-primary);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .row {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
  }
  .row.label {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    opacity: 0.7;
    margin-top: 0.4rem;
  }
  .counter {
    font-size: 0.85rem;
    opacity: 0.75;
  }
  .hint {
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.45;
    opacity: 0.75;
  }
  /* Lectura del plano ajustado: va en tono de acento para que se distinga de
     una explicación normal. */
  .plane-info {
    color: #4dd8e6;
    opacity: 0.95;
    font-variant-numeric: tabular-nums;
  }
  .status {
    font-size: 0.8rem;
    opacity: 0.75;
    border-top: 1px solid var(--m3c-outline-variant);
    padding-top: 0.5rem;
  }
</style>

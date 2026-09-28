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
  import { history } from "../lib/history.svelte.js";
  import type { ThreeEngine } from "../lib/three/engine.js";

  let { engine }: { engine: ThreeEngine | null } = $props();

  const TABS: Array<{ id: UiTab; label: string; hint: string }> = [
    { id: "transform", label: "Mover", hint: "Gizmo de transformación" },
    { id: "selection", label: "Seleccionar", hint: "Pincel, región y lazo" },
    { id: "cut", label: "Corte", hint: "Corte por plano y encastres" },
  ];

  function resetSlider(key: keyof typeof DEFAULTS) {
    appState[key] = DEFAULTS[key];
  }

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
    history.checkpoint(engine, "Crear encastre");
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
    history.checkpoint(engine, "Aplicar corte");
    appState.busy = true;
    appState.busyLabel = "Midiendo la región…";
    try {
      const res = await splitThrough(engine, appState.clearance, (label) => {
        appState.busyLabel = label;
      });
      const lista = res.pieces
        .map((p) => `${p.name} (${p.tris.toLocaleString("es")} tris)`)
        .join(" + ");
      // Se informa del material perdido: es el coste real de la holgura.
      const perdido = res.lostVolume;
      appState.statusMessage =
        `Corte en ${res.pieces.length}: ${lista}. ` +
        `Holgura ${res.clearance.toFixed(2)} mm · material perdido ${perdido.toFixed(1)} mm³.`;
      snackbar(`Pieza partida en ${res.pieces.length}`, undefined, true);
    } catch (err) {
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
    history.checkpoint(engine, "Extraer pieza");
    appState.busy = true;
    appState.busyLabel = "Midiendo la región…";
    try {
      const res = await extractPlug(
        engine,
        appState.cutDepth,
        appState.clearance,
        appState.invertSide,
        (label) => (appState.busyLabel = label),
      );
      appState.statusMessage =
        `Extraído: ${res.cutName} (${res.trisCut.toLocaleString("es")} tris, ` +
        `${res.volumeCut.toFixed(1)} mm³); queda ${res.bodyName} ` +
        `(${res.trisBody.toLocaleString("es")} tris). Área ${res.area.toFixed(1)} mm².`;
      snackbar("Pieza extraída: ya puedes moverla", undefined, true);
    } catch (err) {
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
    history.checkpoint(engine, "Separar piezas");
    appState.busy = true;
    appState.busyLabel = "Analizando sólidos…";
    try {
      const res = await separatePieces(engine, (label) => {
        appState.busyLabel = label;
      });
      if (res.count <= 1) {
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
    history.checkpoint(engine, "Corte por plano");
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
            title="Mover (V · 1)"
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
            title="Rotar (R · 2)"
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
            title="Escala (S · 3)"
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

        <p class="hint">
          Elige una herramienta y usa el gizmo en el visor. Pulsa de nuevo el
          botón o <kbd>Escape</kbd> para salir del modo.
        </p>

        <div class="row">
          <Button
            variant="text"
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
            title="Pincel (B · 4)"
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
            title="Región (W · 5)"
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
            title="Lazo (L · 6)"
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
            bind:value={appState.regionAngle}
            min={5}
            max={90}
            step={1}
            defaultValue={DEFAULTS.regionAngle}
            format={(n) => `${n.toFixed(0)}°`}
            onreset={() => resetSlider("regionAngle")}
          />
        {:else}
          <p class="hint">
            Elige una herramienta arriba para pintar. <kbd>Alt</kbd> + clic
            borra la selección; <kbd>Alt</kbd> + rueda ajusta el tamaño o la
            sensibilidad; <kbd>Mayús</kbd> + arrastrar gira la cámara sin pintar.
          </p>
        {/if}

        <!-- «Junta» solo tiene sentido si la selección no está vacía: sin caras
          seleccionadas Suavizar no hace nada. -->
        {#if appState.selectedCount > 0}
          <SliderRow
            label="Junta (Suavizar)"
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
            title="Crear: expandir selección"
            aria-label="Crear: expandir selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("grow")}
          >
            <Icon icon={iconGrow} />
          </Button>
          <Button
            variant="tonal"
            iconType="full"
            title="Suavizar bordes (Junta pasadas)"
            aria-label="Suavizar bordes de la selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("smooth")}
          >
            <Icon icon={iconSmooth} />
          </Button>
          <Button
            variant="tonal"
            iconType="full"
            title="Rellenar huecos"
            aria-label="Rellenar huecos de la selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("fill")}
          >
            <Icon icon={iconFill} />
          </Button>
          <Button
            variant="text"
            iconType="full"
            title="Invertir selección"
            aria-label="Invertir selección"
            disabled={appState.selectedCount === 0}
            onclick={() => selOp("invert")}
          >
            <Icon icon={iconInvert} />
          </Button>
          <Button
            variant="text"
            iconType="full"
            title="Limpiar selección"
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
        <p class="hint">
          «Holgura» es el juego entre las partes: lo que sobra al cortar o al
          ensamblar. Sirve para «Aplicar corte», «Extraer pieza» y el encastre.
        </p>
        <SliderRow
          label="Holgura"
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
          <Button variant="outlined" square label>
            <input
              type="radio"
              name="axis"
              checked={appState.planeAxis === "x"}
              onchange={() => (appState.planeAxis = "x")}
            />
            X
          </Button>
          <Button variant="outlined" square label>
            <input
              type="radio"
              name="axis"
              checked={appState.planeAxis === "y"}
              onchange={() => (appState.planeAxis = "y")}
            />
            Y
          </Button>
          <Button variant="outlined" square label>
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
            onclick={() => void cutByPlane()}
          >
            {appState.busy ? "Cortando…" : "Cortar por plano"}
          </Button>
        </div>

        <div class="row label">Aplicar corte (partir en dos)</div>
        <p class="hint">
          Pinta una <strong>franja</strong> que cruce la pieza de lado a lado y esto
          la parte en dos mitades que encajan. Es lo que sirve cuando la figura no
          cabe en la cama de la impresora.
        </p>
        <div class="row">
          <Button
            variant="filled"
            disabled={appState.pieces.length === 0 ||
              appState.busy ||
              appState.selectedCount === 0}
            title="Partir la pieza en dos por la franja pintada"
            onclick={() => void applyCut()}
          >
            Aplicar corte
          </Button>
        </div>

        <div class="row label">Extraer pieza (sacar un detalle)</div>
        <p class="hint">
          Saca un tapón de la profundidad que elijas, sin partir la figura. Para
          imprimir unos ojos u otro detalle de otro color.
        </p>
        <SliderRow
          label="Profundidad del tapón"
          bind:value={appState.cutDepth}
          min={0.5}
          max={20}
          step={0.5}
          defaultValue={DEFAULTS.cutDepth}
          format={(n) => `${n.toFixed(1)} mm`}
          onreset={() => resetSlider("cutDepth")}
        />
        <div class="row">
          <Button
            variant="tonal"
            disabled={appState.pieces.length === 0 ||
              appState.busy ||
              appState.selectedCount === 0}
            title="Desprender la zona pintada como pieza independiente"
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
        <p class="hint">
          Marca en <strong>Seleccionar</strong> la zona del encastre. El trozo se
          queda pegado a la pieza y hace de espiga: sirve para unir dos partes sin
          que se vean.
        </p>
        <SliderRow
          label="Relieve del encastre"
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
            title="Talla la hembra en la pieza y genera el macho como pieza aparte"
            onclick={() => void createJoint()}
          >
            Crear encastre
          </Button>
        </div>

        <div class="row label">Reparar</div>
        <p class="hint">
          Algunos modelos traen varias partes sueltas en un solo archivo
          (cabeza, patas, cuerpo) y eso rompe los cortes. «Separar piezas» las
          divide en sólidos independientes.
        </p>
        <div class="row">
          <Button
            variant="outlined"
            iconType="full"
            disabled={appState.pieces.length === 0 || appState.busy}
            title="Separar la pieza en sus sólidos independientes"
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
  kbd {
    font-family: inherit;
    font-size: 0.95em;
    padding: 0 0.25rem;
    border: 1px solid var(--m3c-outline-variant);
    border-radius: 4px;
  }
  .status {
    font-size: 0.8rem;
    opacity: 0.75;
    border-top: 1px solid var(--m3c-outline-variant);
    padding-top: 0.5rem;
  }
</style>

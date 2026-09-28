<script lang="ts">
  import {
    Button,
    ConnectedButtons,
    Card,
    Slider,
    LinearProgress,
    snackbar,
    Icon,
  } from "m3-svelte";
  import iconReset from "@ktibow/iconset-material-symbols/restart-alt";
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
  import { appState, DEFAULTS } from "../lib/stores.svelte.js";
  import { setTransformMode, setSelectionMode } from "../lib/modes.js";
  import {
    splitActiveByPlane,
    createTenonJoint,
  } from "../lib/three/manifold.js";
  import { history } from "../lib/history.svelte.js";
  import type { ThreeEngine } from "../lib/three/engine.js";

  let { engine }: { engine: ThreeEngine | null } = $props();

  type SliderKey = keyof typeof DEFAULTS;

  function resetSlider(key: SliderKey) {
    appState[key] = DEFAULTS[key];
  }

  /** Clic central sobre la fila del slider → restaura el valor por defecto. */
  function onSliderAux(
    e: MouseEvent & { currentTarget: HTMLElement },
    key: SliderKey,
  ) {
    if (e.button !== 1) return;
    e.preventDefault();
    resetSlider(key);
  }

  /** Evita el autoscroll del navegador al pulsar el botón central. */
  function killAutoscroll(e: MouseEvent) {
    if (e.button === 1) e.preventDefault();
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
    if (op === "smooth") n = engine.selection.smooth(mesh);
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
    <div class="row label">Transformar</div>
    <!-- Botones toggle explícitos (sin el patrón label+checkbox de m3: el clic
      en un <label> dispara el onclick dos veces —el del label y el reenviado
      al checkbox— y el modo se activa y desactiva en el mismo clic). -->
    <div data-tour="transform">
      <ConnectedButtons>
        <Button
          variant={appState.transformMode === "translate" ? "filled" : "tonal"}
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
    </div>

    <div class="row">
      <Button
        variant="text"
        disabled={appState.pieces.length === 0}
        onclick={() => {
          if (engine) history.checkpoint(engine, "Limpiar escena");
          engine?.clear();
        }}
      >
        Limpiar
      </Button>
    </div>

    <div class="row label">
      Selección ({appState.selectedCount.toLocaleString("es")} caras)
    </div>
    <div data-tour="selection">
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
          variant={appState.selectionMode === "region" ? "filled" : "outlined"}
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
    </div>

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
        title="Suavizar bordes"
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

    <div
      class="slider-row"
      role="presentation"
      onauxclick={(e) => onSliderAux(e, "brushSize")}
      onmousedown={killAutoscroll}
    >
      <span class="slider-head">
        <span>Tamaño pincel</span>
        <Button
          variant="text"
          size="xs"
          iconType="full"
          title="Restablecer ({DEFAULTS.brushSize})"
          aria-label="Restablecer tamaño de pincel"
          onclick={() => resetSlider("brushSize")}
        >
          <Icon icon={iconReset} />
        </Button>
      </span>
      <Slider bind:value={appState.brushSize} min={1} max={60} step={1} />
    </div>
    <div
      class="slider-row"
      role="presentation"
      onauxclick={(e) => onSliderAux(e, "regionAngle")}
      onmousedown={killAutoscroll}
    >
      <span class="slider-head">
        <span>Sensibilidad región</span>
        <Button
          variant="text"
          size="xs"
          iconType="full"
          title="Restablecer ({DEFAULTS.regionAngle}°)"
          aria-label="Restablecer sensibilidad de región"
          onclick={() => resetSlider("regionAngle")}
        >
          <Icon icon={iconReset} />
        </Button>
      </span>
      <Slider
        bind:value={appState.regionAngle}
        min={5}
        max={90}
        step={1}
        format={(n) => `${n.toFixed(0)}°`}
      />
    </div>

    <div data-tour="cut">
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
      <div
        class="slider-row"
        role="presentation"
        onauxclick={(e) => onSliderAux(e, "planeOffset")}
        onmousedown={killAutoscroll}
      >
        <span class="slider-head">
          <span>Offset</span>
          <Button
            variant="text"
            size="xs"
            iconType="full"
            title="Restablecer ({DEFAULTS.planeOffset} mm)"
            aria-label="Restablecer offset del plano"
            onclick={() => resetSlider("planeOffset")}
          >
            <Icon icon={iconReset} />
          </Button>
        </span>
        <Slider
          bind:value={appState.planeOffset}
          min={-100}
          max={100}
          step={0.5}
          format={(n) => `${n.toFixed(1)} mm`}
        />
      </div>
      <div
        class="slider-row"
        role="presentation"
        onauxclick={(e) => onSliderAux(e, "clearance")}
        onmousedown={killAutoscroll}
      >
        <span class="slider-head">
          <span>Holgura</span>
          <Button
            variant="text"
            size="xs"
            iconType="full"
            title="Restablecer ({DEFAULTS.clearance.toFixed(2)} mm)"
            aria-label="Restablecer holgura"
            onclick={() => resetSlider("clearance")}
          >
            <Icon icon={iconReset} />
          </Button>
        </span>
        <Slider
          bind:value={appState.clearance}
          min={0}
          max={0.5}
          step={0.05}
          format={(n) => `${n.toFixed(2)} mm`}
        />
      </div>
      <div
        class="slider-row"
        role="presentation"
        onauxclick={(e) => onSliderAux(e, "reliefDepth")}
        onmousedown={killAutoscroll}
      >
        <span class="slider-head">
          <span>Relieve</span>
          <Button
            variant="text"
            size="xs"
            iconType="full"
            title="Restablecer ({DEFAULTS.reliefDepth.toFixed(1)} mm)"
            aria-label="Restablecer relieve"
            onclick={() => resetSlider("reliefDepth")}
          >
            <Icon icon={iconReset} />
          </Button>
        </span>
        <Slider
          bind:value={appState.reliefDepth}
          min={0}
          max={10}
          step={0.5}
          format={(n) => `${n.toFixed(1)} mm`}
        />
      </div>
      <div class="row">
        <Button
          variant="filled"
          disabled={appState.pieces.length === 0 || appState.busy}
          onclick={() => void cutByPlane()}
        >
          {appState.busy ? "Cortando…" : "Cortar por plano"}
        </Button>
        <Button
          variant="tonal"
          disabled={appState.pieces.length === 0 ||
            appState.busy ||
            appState.selectedCount === 0}
          onclick={() => void createJoint()}
        >
          Crear encastre
        </Button>
      </div>
    </div>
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
    padding: 1rem;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }
  .row {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
  }
  .label {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    opacity: 0.7;
    margin-top: 0.4rem;
  }
  .slider-row {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    font-size: 0.85rem;
  }
  .slider-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem;
  }
  .slider-head :global(.m3-container) {
    flex-shrink: 0;
  }
  .status {
    font-size: 0.8rem;
    opacity: 0.75;
    border-top: 1px solid var(--m3c-outline-variant);
    padding-top: 0.5rem;
  }
</style>

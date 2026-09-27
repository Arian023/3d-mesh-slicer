<script lang="ts">
  import { Button, ConnectedButtons, Card, Slider } from 'm3-svelte';
  import { appState } from '../lib/stores.svelte.js';
  import type { ThreeEngine } from '../lib/three/engine.js';

  let { engine, viewportRef }: { engine: ThreeEngine | null; viewportRef: { openFileDialog: () => void } | null } =
    $props();

  function setMode(mode: 'translate' | 'rotate' | 'scale' | null) {
    appState.transformMode = mode;
    engine?.setTransformMode(mode);
  }
</script>

<Card variant="elevated">
  <div class="panel">
    <div class="row title">Visor 3D</div>

    <div class="row">
      <Button variant="filled" onclick={() => viewportRef?.openFileDialog()}>Subir modelo</Button>
      <Button
        variant="outlined"
        disabled={appState.pieces.length === 0}
        onclick={() => {
          const mesh = engine?.getActiveMesh();
          if (mesh && engine) engine.fitCameraToObject(mesh);
        }}
      >
        Encuadrar
      </Button>
    </div>

    <div class="row label">Transformar</div>
    <ConnectedButtons>
      <Button
        variant="tonal"
        square
        label
        onclick={() => setMode(appState.transformMode === 'translate' ? null : 'translate')}
      >
        <input type="checkbox" checked={appState.transformMode === 'translate'} readonly tabindex="-1" />
        Mover
      </Button>
      <Button
        variant="tonal"
        square
        label
        onclick={() => setMode(appState.transformMode === 'rotate' ? null : 'rotate')}
      >
        <input type="checkbox" checked={appState.transformMode === 'rotate'} readonly tabindex="-1" />
        Rotar
      </Button>
      <Button
        variant="tonal"
        square
        label
        onclick={() => setMode(appState.transformMode === 'scale' ? null : 'scale')}
      >
        <input type="checkbox" checked={appState.transformMode === 'scale'} readonly tabindex="-1" />
        Escala
      </Button>
    </ConnectedButtons>

    <div class="row">
      <Button
        variant="text"
        disabled={appState.pieces.length === 0}
        onclick={() => engine?.centerPivot()}
      >
        Centrar pívot
      </Button>
      <Button
        variant="text"
        disabled={appState.pieces.length === 0}
        onclick={() => {
          engine?.clear();
        }}
      >
        Limpiar
      </Button>
    </div>

    <div class="row label">Selección (Fase 2)</div>
    <ConnectedButtons>
      <Button variant="outlined" square label>
        <input type="radio" name="selmode" checked={appState.selectionMode === 'brush'} onchange={() => (appState.selectionMode = 'brush')} />
        Pincel
      </Button>
      <Button variant="outlined" square label>
        <input type="radio" name="selmode" checked={appState.selectionMode === 'region'} onchange={() => (appState.selectionMode = 'region')} />
        Región
      </Button>
      <Button variant="outlined" square label>
        <input type="radio" name="selmode" checked={appState.selectionMode === 'lasso'} onchange={() => (appState.selectionMode = 'lasso')} />
        Lazo
      </Button>
    </ConnectedButtons>

    <div class="slider-row">
      <span>Tamaño pincel</span>
      <Slider bind:value={appState.brushSize} min={1} max={60} step={1} />
    </div>
    <div class="slider-row">
      <span>Sensibilidad región</span>
      <Slider bind:value={appState.regionAngle} min={5} max={90} step={1} format={(n) => `${n.toFixed(0)}°`} />
    </div>

    <div class="row label">Corte por plano (Fase 3)</div>
    <ConnectedButtons>
      <Button variant="outlined" square label>
        <input type="radio" name="axis" checked={appState.planeAxis === 'x'} onchange={() => (appState.planeAxis = 'x')} />
        X
      </Button>
      <Button variant="outlined" square label>
        <input type="radio" name="axis" checked={appState.planeAxis === 'y'} onchange={() => (appState.planeAxis = 'y')} />
        Y
      </Button>
      <Button variant="outlined" square label>
        <input type="radio" name="axis" checked={appState.planeAxis === 'z'} onchange={() => (appState.planeAxis = 'z')} />
        Z
      </Button>
    </ConnectedButtons>
    <div class="slider-row">
      <span>Offset</span>
      <Slider bind:value={appState.planeOffset} min={-100} max={100} step={0.5} format={(n) => `${n.toFixed(1)} mm`} />
    </div>
    <div class="slider-row">
      <span>Holgura</span>
      <Slider bind:value={appState.clearance} min={0} max={0.5} step={0.05} format={(n) => `${n.toFixed(2)} mm`} />
    </div>
    <div class="slider-row">
      <span>Relieve</span>
      <Slider bind:value={appState.reliefDepth} min={0} max={10} step={0.5} format={(n) => `${n.toFixed(1)} mm`} />
    </div>

    <div class="status">{appState.statusMessage}</div>
  </div>
</Card>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 1rem;
    min-width: 280px;
    max-width: 340px;
  }
  .row {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
  }
  .title {
    font-weight: 600;
    font-size: 1.05rem;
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
  .status {
    font-size: 0.8rem;
    opacity: 0.75;
    border-top: 1px solid var(--m3c-outline-variant);
    padding-top: 0.5rem;
  }
</style>

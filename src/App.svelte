<script lang="ts">
  import { Snackbar, LinearProgress } from 'm3-svelte';
  import Viewport3D from './components/Viewport3D.svelte';
  import ControlPanel from './components/ControlPanel.svelte';
  import PieceList from './components/PieceList.svelte';
  import { appState } from './lib/stores.svelte.js';
  import type { ThreeEngine } from './lib/three/engine.js';

  let engine = $state<ThreeEngine | null>(null);
  let viewportRef = $state<{ openFileDialog: () => void } | null>(null);
</script>

<div class="app">
  <header class="topbar">
    <div class="brand">
      <span class="dot"></span>
      <div>
        <div class="title">3D Mesh Slicer</div>
        <div class="subtitle">Corte y encastre para impresión 3D · STL</div>
      </div>
    </div>
    <div class="topstatus">{appState.statusMessage}</div>
  </header>

  {#if appState.busy}
    <div class="busy"><LinearProgress percent={50} title="Cargando" /></div>
  {/if}

  <main class="layout">
    <div class="viewport-col">
      <Viewport3D bind:engine bind:this={viewportRef} />
    </div>
    <aside class="side-col">
      <ControlPanel {engine} {viewportRef} />
      <PieceList {engine} />
    </aside>
  </main>
</div>

<Snackbar />

<style>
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
    align-items: center;
    justify-content: space-between;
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
  .topstatus {
    font-size: 0.85rem;
    opacity: 0.8;
    text-align: right;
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
    max-height: calc(100dvh - 120px);
  }
  @media (max-width: 900px) {
    .layout {
      flex-direction: column;
    }
    .side-col {
      max-height: none;
    }
  }
</style>

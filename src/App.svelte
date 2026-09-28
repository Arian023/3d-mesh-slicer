<script lang="ts">
  import { onMount } from 'svelte';
  import { Snackbar, LinearProgress, Button, Icon } from 'm3-svelte';
  import iconUndo from '@ktibow/iconset-material-symbols/undo';
  import iconRedo from '@ktibow/iconset-material-symbols/redo';
  import Viewport3D from './components/Viewport3D.svelte';
  import ControlPanel from './components/ControlPanel.svelte';
  import PieceList from './components/PieceList.svelte';
  import { appState } from './lib/stores.svelte.js';
  import { history } from './lib/history.svelte.js';
  import type { ThreeEngine } from './lib/three/engine.js';

  let engine = $state<ThreeEngine | null>(null);
  let viewportRef = $state<{ openFileDialog: () => void } | null>(null);

  function undo() {
    if (!engine || !history.canUndo) return;
    history.undo(engine);
    appState.statusMessage = 'Deshecho';
  }

  function redo() {
    if (!engine || !history.canRedo) return;
    history.redo(engine);
    appState.statusMessage = 'Rehecho';
  }

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.key.toLowerCase() === 'y') || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
</script>

<div class="app">
  <header class="topbar">
    <div class="brand">
      <span class="dot"></span>
      <div>
        <div class="title">3D Mesh Slicer</div>
        <div class="subtitle">Corte y encastre para impresión 3D · STL · 3MF · OBJ</div>
      </div>
    </div>
    <div class="top-actions">
      <Button variant="text" iconType="full" disabled={!history.canUndo} onclick={undo}>
        <Icon icon={iconUndo} />
      </Button>
      <Button variant="text" iconType="full" disabled={!history.canRedo} onclick={redo}>
        <Icon icon={iconRedo} />
      </Button>
    </div>
    <div class="topstatus">{appState.statusMessage}</div>
  </header>

  {#if appState.busy}
    <div class="busy"><LinearProgress percent={50} title={appState.busyLabel || 'Procesando'} /></div>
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
    gap: 0.1rem;
    margin-left: auto;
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

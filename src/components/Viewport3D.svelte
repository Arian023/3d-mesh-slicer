<script lang="ts">
  import { onMount } from 'svelte';
  import { ThreeEngine } from '../lib/three/engine.js';
  import { appState } from '../lib/stores.svelte.js';

  let { engine = $bindable<ThreeEngine | null>(null) }: { engine: ThreeEngine | null } = $props();

  let container: HTMLDivElement;
  let fileInput: HTMLInputElement;

  function syncPieces() {
    if (!engine) return;
    appState.pieces = engine.pieces.map((p) => ({
      id: p.id,
      name: p.name,
      visible: p.mesh.visible,
      color: p.color,
      triangleCount: Math.round(p.mesh.geometry.attributes.position.count / 3),
    }));
    appState.activePieceId = engine.activePieceId;
    appState.touch();
  }

  async function handleFiles(files: FileList | File[]) {
    if (!engine) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    appState.isLoadingModel = true;
    try {
      for (const f of list) await engine.loadSTLFile(f);
      syncPieces();
    } finally {
      appState.isLoadingModel = false;
    }
  }

  onMount(() => {
    const eng = new ThreeEngine(container, {
      onPiecesChanged: syncPieces,
      onStatus: (msg) => (appState.statusMessage = msg),
    });
    engine = eng;
    syncPieces();

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      appState.isDraggingFile = true;
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.target === container) appState.isDraggingFile = false;
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      appState.isDraggingFile = false;
      if (e.dataTransfer?.files) await handleFiles(e.dataTransfer.files);
    };
    container.addEventListener('dragover', onDragOver);
    container.addEventListener('dragleave', onDragLeave);
    container.addEventListener('drop', onDrop);

    // Sincroniza modo de transformación y pieza activa desde el estado global.
    const interval = setInterval(() => {
      if (!engine) return;
      engine.setActivePiece(appState.activePieceId);
    }, 300);

    return () => {
      clearInterval(interval);
      container.removeEventListener('dragover', onDragOver);
      container.removeEventListener('dragleave', onDragLeave);
      container.removeEventListener('drop', onDrop);
      eng.dispose();
      engine = null;
    };
  });

  export function openFileDialog() {
    fileInput.click();
  }
</script>

<div class="viewport-wrap" bind:this={container} class:dragging={appState.isDraggingFile}>
  {#if appState.isDraggingFile}
    <div class="drop-hint">Suelta el .stl aquí</div>
  {/if}
  {#if appState.pieces.length === 0 && !appState.isDraggingFile}
    <div class="empty-hint">
      <p><strong>Sin modelo</strong></p>
      <p>Arrastra un .stl o pulsa “Subir modelo”.</p>
    </div>
  {/if}
</div>

<input
  bind:this={fileInput}
  type="file"
  accept=".stl"
  multiple
  hidden
  onchange={(e) => {
    const t = e.currentTarget;
    if (t.files) void handleFiles(t.files);
    t.value = '';
  }}
/>

<style>
  .viewport-wrap {
    position: relative;
    flex: 1;
    min-height: 0;
    min-width: 0;
    background:
      radial-gradient(1200px 600px at 30% 10%, rgba(103, 80, 164, 0.14), transparent),
      var(--m3c-surface-container-low);
    border-radius: var(--m3-shape-large);
    overflow: hidden;
    border: 1px solid var(--m3c-outline-variant);
  }
  .viewport-wrap :global(canvas) {
    display: block;
    width: 100% !important;
    height: 100% !important;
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
</style>

<script lang="ts">
  import { ListItem, Icon, Button, Card, snackbar } from 'm3-svelte';
  import iconVisibility from '@ktibow/iconset-material-symbols/visibility';
  import iconVisibilityOff from '@ktibow/iconset-material-symbols/visibility-off';
  import iconDelete from '@ktibow/iconset-material-symbols/delete';
  import iconDownload from '@ktibow/iconset-material-symbols/download';
  import iconFilterAlt from '@ktibow/iconset-material-symbols/filter-alt';
  import { appState } from '../lib/stores.svelte.js';
  import { history } from '../lib/history.svelte.js';
  import { exportPiece } from '../lib/three/export.js';
  import type { ThreeEngine } from '../lib/three/engine.js';

  let { engine }: { engine: ThreeEngine | null } = $props();

  // Aislar: muestra solo una pieza (guarda el estado previo para restaurar).
  let isolatedId = $state<string | null>(null);
  let prevVisibility = $state<Record<string, boolean>>({});

  function syncMeta(id: string) {
    const meta = appState.pieces.find((p) => p.id === id);
    const piece = engine?.pieces.find((p) => p.id === id);
    if (meta && piece) meta.visible = piece.mesh.visible;
  }

  function toggleVisible(id: string) {
    const piece = engine?.pieces.find((p) => p.id === id);
    if (!piece || !engine) return;
    engine.setPieceVisible(id, !piece.mesh.visible);
    if (!piece.mesh.visible && isolatedId === id) isolatedId = null;
    syncMeta(id);
  }

  function isolate(id: string) {
    if (!engine) return;
    if (isolatedId === id) {
      for (const [pid, vis] of Object.entries(prevVisibility)) {
        engine.setPieceVisible(pid, vis);
        syncMeta(pid);
      }
      isolatedId = null;
      return;
    }
    prevVisibility = {};
    for (const p of engine.pieces) {
      prevVisibility[p.id] = p.mesh.visible;
      engine.setPieceVisible(p.id, p.id === id);
      syncMeta(p.id);
    }
    isolatedId = id;
  }

  function remove(id: string) {
    if (!engine) return;
    history.checkpoint(engine);
    engine.removePiece(id);
    if (isolatedId === id) isolatedId = null;
  }

  function download(id: string) {
    if (!engine) return;
    try {
      const filename = exportPiece(engine, id);
      snackbar(`Exportado ${filename}`, undefined, true);
    } catch (err) {
      snackbar(`Exportación fallida: ${err instanceof Error ? err.message : err}`, undefined, true);
    }
  }

  function select(id: string) {
    appState.activePieceId = id;
    engine?.setActivePiece(id);
  }
</script>

<Card variant="outlined">
  <div class="list">
    <div class="head">Piezas ({appState.pieces.length})</div>
    {#if appState.pieces.length === 0}
      <div class="empty">Carga un modelo para verlo aquí.</div>
    {:else}
      {#each appState.pieces as piece (piece.id)}
        <ListItem
          headline={piece.name}
          supporting={`${piece.triangleCount.toLocaleString('es')} tris · ${piece.id}`}
        >
          {#snippet leading()}
            <input
              type="color"
              value={piece.color}
              aria-label="Color de {piece.name}"
              onchange={(e) => {
                const c = e.currentTarget.value;
                engine?.setPieceColor(piece.id, c);
                piece.color = c;
              }}
            />
          {/snippet}
          {#snippet trailing()}
            <div class="actions">
              <Button
                variant="text"
                iconType="full"
                onclick={() => toggleVisible(piece.id)}
              >
                <Icon icon={piece.visible ? iconVisibility : iconVisibilityOff} />
              </Button>
              <Button variant="text" iconType="full" onclick={() => isolate(piece.id)}>
                <Icon icon={iconFilterAlt} />
              </Button>
              <Button variant="text" iconType="full" onclick={() => download(piece.id)}>
                <Icon icon={iconDownload} />
              </Button>
              <Button variant="text" iconType="full" onclick={() => remove(piece.id)}>
                <Icon icon={iconDelete} />
              </Button>
            </div>
          {/snippet}
        </ListItem>
        {#if appState.activePieceId !== piece.id}
          <button class="activate" onclick={() => select(piece.id)}>
            Activar {piece.name}
          </button>
        {/if}
      {/each}
    {/if}
  </div>
</Card>

<style>
  .list {
    display: flex;
    flex-direction: column;
    padding: 0.75rem;
    gap: 0.25rem;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }
  .head {
    font-weight: 600;
    margin-bottom: 0.25rem;
  }
  .empty {
    font-size: 0.85rem;
    opacity: 0.7;
  }
  /* ListItem de m3-svelte usa `display: contents` en leading/trailing y texto
     sin ellipsis: sin estos overrides los 4 botones se recortan y el color
     picker colapsa cuando el nombre de la pieza es largo. */
  .list :global(.m3-container) {
    padding: 0.5rem 0.5rem 0.5rem 0.75rem;
    gap: 0.6rem;
    min-width: 0;
  }
  .list :global(.body) {
    min-width: 0;
    flex: 1 1 auto;
  }
  .list :global(.headline),
  .list :global(.supporting) {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: flex;
    gap: 0;
    flex-shrink: 0;
  }
  .actions :global(.m3-container) {
    padding: 0 0.35rem;
  }
  input[type='color'] {
    width: 1.75rem;
    height: 1.75rem;
    flex-shrink: 0;
    border: none;
    background: none;
    padding: 0;
    cursor: pointer;
  }
  .activate {
    align-self: flex-start;
    margin: 0 0 0.35rem 3rem;
    font-size: 0.75rem;
    background: none;
    border: none;
    color: var(--m3c-primary);
    cursor: pointer;
    padding: 0.15rem 0.4rem;
    border-radius: var(--m3-shape-small);
  }
  .activate:hover {
    background: var(--m3c-secondary-container);
  }
</style>

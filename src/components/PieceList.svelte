<script lang="ts">
  import { ListItem, Icon, Button, Card } from 'm3-svelte';
  import iconVisibility from '@ktibow/iconset-material-symbols/visibility';
  import iconVisibilityOff from '@ktibow/iconset-material-symbols/visibility-off';
  import iconDelete from '@ktibow/iconset-material-symbols/delete';
  import { appState } from '../lib/stores.svelte.js';
  import type { ThreeEngine } from '../lib/three/engine.js';

  let { engine }: { engine: ThreeEngine | null } = $props();

  function toggleVisible(id: string, visible: boolean) {
    engine?.setPieceVisible(id, !visible);
    const meta = appState.pieces.find((p) => p.id === id);
    if (meta) meta.visible = !visible;
  }
</script>

<Card variant="outlined">
  <div class="list">
    <div class="head">Piezas ({appState.pieces.length})</div>
    {#if appState.pieces.length === 0}
      <div class="empty">Carga un STL para verlo aquí.</div>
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
                onclick={() => toggleVisible(piece.id, piece.visible)}
              >
                <Icon icon={piece.visible ? iconVisibility : iconVisibilityOff} />
              </Button>
              <Button variant="text" iconType="full" onclick={() => engine?.removePiece(piece.id)}>
                <Icon icon={iconDelete} />
              </Button>
            </div>
          {/snippet}
        </ListItem>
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
    min-width: 280px;
    max-width: 340px;
  }
  .head {
    font-weight: 600;
    margin-bottom: 0.25rem;
  }
  .empty {
    font-size: 0.85rem;
    opacity: 0.7;
  }
  .actions {
    display: flex;
    gap: 0.25rem;
  }
  input[type='color'] {
    width: 1.75rem;
    height: 1.75rem;
    border: none;
    background: none;
    padding: 0;
    cursor: pointer;
  }
</style>

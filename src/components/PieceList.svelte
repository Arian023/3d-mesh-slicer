<script lang="ts">
  import { Icon, Button, Card, snackbar } from "m3-svelte";
  import iconVisibility from "@ktibow/iconset-material-symbols/visibility";
  import iconVisibilityOff from "@ktibow/iconset-material-symbols/visibility-off";
  import iconDelete from "@ktibow/iconset-material-symbols/delete";
  import iconDownload from "@ktibow/iconset-material-symbols/download";
  import iconFilterAlt from "@ktibow/iconset-material-symbols/filter-alt";
  import { appState } from "../lib/stores.svelte.js";
  import { history } from "../lib/history.svelte.js";
  import { exportPiece } from "../lib/three/export.js";
  import type { ThreeEngine } from "../lib/three/engine.js";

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
    history.checkpoint(engine, "Eliminar pieza");
    engine.removePiece(id);
    if (isolatedId === id) isolatedId = null;
  }

  function download(id: string) {
    if (!engine) return;
    try {
      const filename = exportPiece(engine, id);
      snackbar(`Exportado ${filename}`, undefined, true);
    } catch (err) {
      snackbar(
        `Exportación fallida: ${err instanceof Error ? err.message : err}`,
        undefined,
        true,
      );
    }
  }

  function select(id: string) {
    appState.activePieceId = id;
    engine?.setActivePiece(id);
  }
</script>

<Card variant="outlined">
  <div class="list" data-tour="pieces">
    <div class="head">Piezas ({appState.pieces.length})</div>
    {#if appState.pieces.length === 0}
      <div class="empty">Carga un modelo para verlo aquí.</div>
    {:else}
      {#each appState.pieces as piece (piece.id)}
        <div class="item" class:active={appState.activePieceId === piece.id}>
          <input
            type="color"
            value={piece.color}
            aria-label="Color de {piece.name}"
            title="Color de {piece.name}"
            onchange={(e) => {
              const c = e.currentTarget.value;
              engine?.setPieceColor(piece.id, c);
              piece.color = c;
            }}
          />
          <button
            class="texts"
            title="{piece.name} — clic para activar"
            onclick={() => select(piece.id)}
          >
            <span class="name">{piece.name}</span>
            <span class="meta"
              >{piece.triangleCount.toLocaleString("es")} tris</span
            >
          </button>
          <div class="actions">
            <Button
              variant="text"
              iconType="full"
              title={piece.visible ? "Ocultar" : "Mostrar"}
              aria-label={piece.visible ? "Ocultar pieza" : "Mostrar pieza"}
              onclick={() => toggleVisible(piece.id)}
            >
              <Icon icon={piece.visible ? iconVisibility : iconVisibilityOff} />
            </Button>
            <Button
              variant="text"
              iconType="full"
              title="Aislar pieza"
              aria-label="Aislar pieza"
              onclick={() => isolate(piece.id)}
            >
              <Icon icon={iconFilterAlt} />
            </Button>
            <Button
              variant="text"
              iconType="full"
              title="Descargar .stl"
              aria-label="Descargar pieza como STL"
              onclick={() => download(piece.id)}
            >
              <Icon icon={iconDownload} />
            </Button>
            <Button
              variant="text"
              iconType="full"
              title="Eliminar pieza"
              aria-label="Eliminar pieza"
              onclick={() => remove(piece.id)}
            >
              <Icon icon={iconDelete} />
            </Button>
          </div>
        </div>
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
  /* Filas propias (sin ListItem): el ListItem de m3-svelte fija la altura por
     nº de líneas y el texto largo se desborda sobre la fila vecina. Aquí cada
     fila crece si hace falta, el texto recorta con ellipsis y las acciones
     quedan ancladas a la derecha con `margin-left: auto`. */
  .item {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    padding: 0.35rem 0.35rem 0.35rem 0.6rem;
    border-radius: var(--m3-shape-medium);
  }
  .item.active {
    background: var(--m3c-secondary-container);
  }
  .texts {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    background: none;
    border: none;
    padding: 0;
    text-align: left;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .name {
    font-size: 0.9rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    font-size: 0.75rem;
    opacity: 0.7;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0;
    flex: 0 0 auto;
    margin-left: auto;
  }
  .actions :global(.m3-container) {
    padding: 0 0.35rem;
  }
  input[type="color"] {
    width: 1.75rem;
    height: 1.75rem;
    flex-shrink: 0;
    border: none;
    background: none;
    padding: 0;
    cursor: pointer;
  }
</style>

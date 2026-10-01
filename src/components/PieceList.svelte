<script lang="ts">
  import { Icon, Button, Card, MenuItem, snackbar } from "m3-svelte";
  import OverflowMenu from "./OverflowMenu.svelte";
  import iconVisibility from "@ktibow/iconset-material-symbols/visibility";
  import iconVisibilityOff from "@ktibow/iconset-material-symbols/visibility-off";
  import iconDelete from "@ktibow/iconset-material-symbols/delete";
  import iconDownload from "@ktibow/iconset-material-symbols/download";
  import iconFilterAlt from "@ktibow/iconset-material-symbols/filter-alt";
  import iconGroup from "@ktibow/iconset-material-symbols/dashboard";
  import iconMerge from "@ktibow/iconset-material-symbols/merge";
  import iconSelectAll from "@ktibow/iconset-material-symbols/select-all";
  import { appState } from "../lib/stores.svelte.js";
  import { history } from "../lib/history.svelte.js";
  import { exportPiece } from "../lib/three/export.js";
  import { mergeAllPieces } from "../lib/three/merge.js";
  import type { ThreeEngine } from "../lib/three/engine.js";

  let { engine }: { engine: ThreeEngine | null } = $props();

  // Aislar: muestra solo una pieza (guarda el estado previo para restaurar).
  let isolatedId = $state<string | null>(null);
  let prevVisibility = $state<Record<string, boolean>>({});

  // Multi-selección para recolorear de golpe varias piezas.
  let picked = $state<string[]>([]);

  const isPicked = (id: string) => picked.includes(id);

  /** Clic en el botón del color: marca/desmarca para recolorear en bloque. */
  function togglePick(id: string) {
    picked = isPicked(id) ? picked.filter((p) => p !== id) : [...picked, id];
  }

  function pickAll() {
    picked =
      picked.length === appState.pieces.length
        ? []
        : appState.pieces.filter((p) => p.visible).map((p) => p.id);
  }

  function paintPicked(e: Event) {
    if (!engine) return;
    const color = (e.currentTarget as HTMLInputElement).value;
    const ids = picked.length > 0 ? picked : [appState.activePieceId ?? ""];
    for (const id of ids) {
      if (!id) continue;
      engine.setPieceColor(id, color);
      const meta = appState.pieces.find((p) => p.id === id);
      if (meta) meta.color = color;
    }
    if (ids.length > 1) {
      snackbar(`${ids.length} piezas pintadas de ${color}`, undefined, true);
    }
  }

  /** «Ensamblaje»: mostrar todo y encuadrar el conjunto. */
  function showAll() {
    if (!engine) return;
    for (const p of engine.pieces) {
      engine.setPieceVisible(p.id, true);
      const meta = appState.pieces.find((m) => m.id === p.id);
      if (meta) meta.visible = true;
    }
    isolatedId = null;
    engine.frameAll();
    appState.statusMessage = `Mostrando las ${engine.pieces.length} piezas.`;
  }

  async function merge() {
    if (!engine || appState.busy || engine.pieces.length < 2) return;
    const mark = history.checkpoint(engine, "Combinar piezas");
    appState.busy = true;
    appState.busyLabel = "Combinando piezas…";
    try {
      const res = await mergeAllPieces(engine, (l) => (appState.busyLabel = l));
      appState.statusMessage =
        `Combinadas ${res.count} piezas en una (${res.tris.toLocaleString("es")} tris, ` +
        `${res.volume.toFixed(1)} mm³). ${res.note}`;
      snackbar(`Piezas combinadas en una sola`, undefined, true);
    } catch (err) {
      history.abandon(mark);
      const msg = err instanceof Error ? err.message : String(err);
      appState.statusMessage = `No se pudo combinar: ${msg}`;
      snackbar(`No se pudo combinar: ${msg}`, undefined, true);
    } finally {
      appState.busy = false;
      appState.busyLabel = "";
    }
  }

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
      <!-- Barra de conjunto: multibloque de color, ensamblaje y combinación. -->
      <div class="toolbar">
        <Button
          variant={picked.length > 0 ? "tonal" : "text"}
          size="xs"
          title={picked.length > 0
            ? `${picked.length} pieza(s) marcadas para pintar`
            : "Marcar todas las piezas visibles para pintarlas del mismo color"}
          onclick={pickAll}
        >
          <Icon icon={iconSelectAll} />
          {picked.length > 0 ? `${picked.length} marcadas` : "Todas"}
        </Button>
        <input
          type="color"
          value="#b3261e"
          aria-label="Pintar {picked.length > 0
            ? `${picked.length} piezas marcadas`
            : 'la pieza activa'}"
          title={picked.length > 0
            ? `Pintar ${picked.length} piezas marcadas`
            : "Pintar la pieza activa"}
          onchange={paintPicked}
        />
        <Button
          variant="text"
          size="xs"
          title="Mostrar todas las piezas y encuadrar el conjunto"
          onclick={showAll}
        >
          <Icon icon={iconGroup} />
          Ensamblaje
        </Button>
        <Button
          variant="text"
          size="xs"
          disabled={appState.pieces.filter((p) => p.visible).length < 2 ||
            appState.busy}
          title="Unir todas las piezas visibles en una sola"
          onclick={() => void merge()}
        >
          <Icon icon={iconMerge} />
          Combinar
        </Button>
      </div>

      {#each appState.pieces as piece (piece.id)}
        <div
          class="item"
          class:active={appState.activePieceId === piece.id}
          class:picked={isPicked(piece.id)}
        >
          <input
            type="color"
            value={piece.color}
            aria-label="Color de {piece.name}"
            title="Pintar {piece.name} (clic en la fila para marcarla en bloque)"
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
            <!-- Marcar para pintar en bloque. Botón de verdad (no un label con
              checkbox): el clic en un <label> dispara el onclick dos veces y
              la marca se pone y se quita en el mismo clic. -->
            <Button
              variant={isPicked(piece.id) ? "tonal" : "text"}
              iconType="full"
              title={isPicked(piece.id)
                ? "Quitar de la selección de color"
                : "Añadir al grupo de color"}
              aria-label={isPicked(piece.id)
                ? `Quitar ${piece.name} del grupo`
                : `Añadir ${piece.name} al grupo`}
              aria-pressed={isPicked(piece.id)}
              onclick={() => togglePick(piece.id)}
            >
              <Icon icon={iconSelectAll} />
            </Button>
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
          <div class="overflow-actions">
            <OverflowMenu label="Acciones de {piece.name}">
              <MenuItem
                icon={iconSelectAll}
                onclick={() => togglePick(piece.id)}
              >
                {isPicked(piece.id)
                  ? "Quitar del grupo de color"
                  : "Añadir al grupo de color"}
              </MenuItem>
              <MenuItem
                icon={piece.visible ? iconVisibility : iconVisibilityOff}
                onclick={() => toggleVisible(piece.id)}
              >
                {piece.visible ? "Ocultar pieza" : "Mostrar pieza"}
              </MenuItem>
              <MenuItem icon={iconFilterAlt} onclick={() => isolate(piece.id)}>
                {isolatedId === piece.id
                  ? "Restaurar visibilidad"
                  : "Aislar pieza"}
              </MenuItem>
              <MenuItem icon={iconDownload} onclick={() => download(piece.id)}>
                Descargar STL
              </MenuItem>
              <MenuItem icon={iconDelete} onclick={() => remove(piece.id)}>
                Eliminar pieza
              </MenuItem>
            </OverflowMenu>
          </div>
        </div>
      {/each}
    {/if}
  </div>
</Card>

<style>
  .list {
    container-type: inline-size;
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
  /* Pieza marcada para pintar en bloque. Distinta de «activa»: son dos cosas
     distintas y se pueden dar a la vez. */
  .item.picked {
    outline: 1px dashed var(--m3c-primary);
    outline-offset: -2px;
  }
  /* Barra de conjunto: los controles que afectan a varias piezas a la vez. */
  .toolbar {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
    padding: 0.3rem 0.35rem 0.5rem 0.35rem;
    margin-bottom: 0.25rem;
    border-bottom: 1px solid var(--m3c-outline-variant);
  }
  .toolbar input[type="color"] {
    width: 1.6rem;
    height: 1.6rem;
    flex-shrink: 0;
    border: 1px solid var(--m3c-outline-variant);
    border-radius: 4px;
    background: none;
    padding: 0;
    cursor: pointer;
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
    max-width: 100%;
    font-size: 0.9rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    max-width: 100%;
    font-size: 0.75rem;
    opacity: 0.7;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: none;
    align-items: center;
    gap: 0;
    flex: 0 0 auto;
    margin-left: auto;
  }
  .actions :global(.m3-container) {
    padding: 0 0.35rem;
  }
  .overflow-actions {
    flex: 0 0 auto;
    margin-left: auto;
  }
  @container (min-width: 420px) {
    .actions {
      display: flex;
    }
    .overflow-actions {
      display: none;
    }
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

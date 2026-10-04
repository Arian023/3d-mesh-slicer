---
name: slicer-ui
description: "Modificar la UI Svelte/m3-svelte de 3D Mesh Slicer: botones, menús de piezas, responsive, sliders, tour, atajos, selección de pieza, gizmos, historial y recuperación de sesión. Usar al editar componentes, estilos o integración de interacción con three."
---

# UI e interacción del proyecto

Usar también las skills Svelte disponibles y el MCP oficial al editar componentes.
Esta skill aporta reglas del proyecto, no sustituye documentación/autofixer Svelte.

## Flujo

1. Identificar el componente, el estado compartido y los callbacks del motor.
2. Reutilizar los handlers que también usan los atajos; no duplicar cambios de modo.
3. Mantener controles accesibles, estado de activación y foco explícitos.
4. Pasar los componentes modificados por autofixer y ejecutar `pnpm check`/lint.
5. Cargar `slicer-browser-qa` para validar layout, menús y gizmos con clics reales.

## m3-svelte y Vite

- `vite.config.ts` requiere `functionsMixins({ deps: ['m3-svelte'] })` y
  `resolve.conditions: [...defaultClientConditions, 'style']`. `['style']`
  reemplaza defaults y puede resolver Svelte servidor, rompiendo `mount()`.
  Tras cambios de resolución, reiniciar Vite; no borrar caches ajenas indiscriminadamente.
- El tema define `@function --m3-density(--size) { result: var(--size); }`.
  Sin ella el CSS conserva alturas inválidas y los botones pierden su tamaño.
- `Button iconType="full"` es **solo-icono** (2,5 rem con tamaño `s`);
  para icono y texto usar **`iconType="left"`**. Fuente: tipos/CSS instalados
  `node_modules/m3-svelte/package/buttons/Button.svelte`.
- Solo iconos Material Symbols de `@ktibow/iconset-material-symbols`.
  Comprobar el archivo antes de importar: `lasso`, `clear`, `export` no existen;
  usar `gesture`, `deselect`, `output`. No emojis ni SVG personalizados; otro
  pack Material es excepción solo si falta el icono necesario.
- Botones solo-icono: `title` y `aria-label` en español, y atajo en `title`.
- Explicaciones de herramientas en `title` (tooltip nativo), no en párrafos
  permanentes del panel. Mantener resultados y errores visibles. `SliderRow`
  reenvía `hint` al wrapper y al input de m3; vincula además un texto oculto con
  `aria-describedby` y `$props.id()` para lectores de pantalla. Los tipos de
  `Slider` instalados no aceptan `aria-description` (`pnpm check`); no forzarlos
  con casts. Fuente: `Slider.svelte` de m3 y QA de Chrome local del panel a 375 px.
- **No usar `Button label + checkbox + onclick` como toggle**: el label reenvía
  otro clic y alterna dos veces. Usar botón real, `aria-pressed` y variante visual.

## Layout y popovers

- No volver a `ListItem` para filas largas con acciones: su altura fija por líneas
  y `display: contents` causaban solapamiento/recorte. `PieceList` usa filas propias,
  `min-width: 0`, ellipsis y color/acciones sin encogerse.
- La lista usa container query: menos de 420 px de **contenido** → `OverflowMenu`;
  desde 420 px → cinco botones. No usar el ancho del viewport para decidir esto.
- `popover="auto"` coloca el menú en la capa superior y evita el recorte del
  aside con overflow. Acotar su posición al viewport; cerrar con acción, fuera
  del menú, scroll/resize y Escape. Escape devuelve foco y **no apaga el gizmo**.
- Antes de `element.contains(event.target)`, comprobar `event.target instanceof Node`:
  el target de `window.resize` es `Window`, y un cast TS no evita el `TypeError`.
- Topbar: historial **dentro** del grupo derecho junto a deshacer/rehacer,
  exportaciones y ayuda. Header/grupos con wrap; grupo derecho en nueva fila
  a ≤1100 px e historial en fila propia a ≤700 px. No ocultar historial en móvil.
- Cards ajustables sin min/max-width fijo: el ancho lo manda `--side-w`.
  Al mover el splitter llamar a `engine.resize()`: no genera `window.resize`.
- Resets de sliders: `DEFAULTS`, botón `restart-alt` tamaño `xs`, botón central
  (`onauxclick`) y bloqueo de autoscroll. Usar el wrapper `.slider-row`.

## Modos, pieza activa e historial

- [modes.ts](../../../src/lib/modes.ts) centraliza modos: selección y transformación
  son excluyentes. `setSelectionMode` alterna solo; `setTransformMode` no:
  quien llama decide si el modo repetido significa `null`.
- `TransformControls` no es `Object3D`: añadir `getHelper()` a la escena.
  Su `.mode` conserva el último modo tras `detach()`, por defecto `translate`.
  El motor guarda activación en `transformMode` y `setActivePiece()` reengancha
  el gizmo. No mostrarlo por comprobar solo `.mode`. Validar Mover/Rotar/Escala,
  eliminación, importación y restauración (`engine.test.ts`).
- Atajos actuales: V/R/S y 1/2/3; B/W/L y 4/5/6; F encuadra, C centra pívot,
  H/? abre tour, Escape limpia modos; Ctrl/Cmd+O/S/E/M importa/exporta todo/
  activa/3MF. Ignorar inputs, textarea, select, contentEditable y combos con Alt.
- El gizmo captura estado en `mouseDown` y publica en `mouseUp` solo si cambió.
  Trazos y `selOp` también evitan pasos vacíos. Las snapshots incluyen selección;
  `undoTo`/`redoTo` saltan entradas con label y el select vuelve a `current`.
- Interceptar Alt+rueda **en captura**, antes de OrbitControls del canvas:
  `{ passive: false, capture: true }` y `stopPropagation()`. Retirar el listener
  con las mismas opciones. `preventDefault()` en burbuja no evita el zoom previo.
- Mayús+arrastrar orbita sin pintar; desactivar hover con botones de puntero pulsados.
- Alt+clic/trazo resta en pincel y región; en lazo guardar Alt al **iniciar** el
  gesto, no exigir mantenerlo hasta soltar. El cursor avisa del borrado. Los
  cursores del visor necesitan `!important`: `TransformControls` escribe
  `cursor:auto` inline aun desactivado. Fuente: Chrome/Playwright local,
  2026-10-03, taza: Región pintó 147 caras y Alt+clic volvió a 0; CSS computado
  `crosshair`/`not-allowed`. Mover/cámara usan `grab`, Rotar `move`, Escala resize.
- Mantener `LinearProgress`, busyLabel y snackbar para operaciones pesadas;
  el booleano debe ir al Worker (`slicer-geometry`), no congelar la UI tras un frame.

## Tour y sesión

- driver.js usa `{{current}}`/`{{total}}`; no tiene `closeBtnText`.
  «Omitir» se inyecta en `onPopoverRender`; cerrar persiste
  `mesh-slicer:tour-seen-v1`. Autoarranque a 700 ms; reapertura con ayuda/H.
- Mantener las siete anclas `upload|viewport|transform|selection|cut|pieces|export`;
  necesitan caja propia, no `display: contents`. `tour.test.ts` detecta huérfanas.
- [session.ts](../../../src/lib/session.ts) persiste en IndexedDB la **última
  snapshot**, no las pilas de historial. Recupera geometría, selección,
  transformaciones, color/visibilidad, no toda la secuencia de deshacer.
- Guardado best-effort: límite `MAX_PERSIST_BYTES`, cuota o ausencia de IndexedDB
  devuelve `false`; carga inválida devuelve `null`. No prometer guardado garantizado.

Fuentes de regresión: `modes.test.ts`, `history.svelte.test.ts`, `engine.test.ts`,
`tour.test.ts`, `session.test.ts` y las comprobaciones de Chrome.

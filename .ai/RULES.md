# Reglas del proyecto (hallazgos duraderos)

Aprendizajes verificados durante el desarrollo. Actualizar este archivo cuando se
descubra algo que evite repetir errores. Ver `AGENTS.md` (obligación de registro).

## Stack real (corrige a `docs/PLAN-2026-09-fases1-5.md`)

- El PLAN cita `@manifold3d/js` (nombre obsoleto). El paquete real es
  **`manifold-3d@3.5.x`**.
- API Manifold 3.x: los booleanos de instancia son `add` / **`subtract`** /
  `intersect` (NO existe `instance.difference`; solo `Manifold.difference(a, b)`
  estático). `splitByPlane(normal, originOffset)` devuelve `[plus, minus]`.
- `ofMesh()` **lanza** `ManifoldError` (`code: 'NotManifold'`) si la malla no es
  estanca: capturar con try/catch, no basta con comprobar `status()` después.

## Three.js: soldadura de vértices (crítico)

- `mergeVertices` solo fusiona vértices si **todos los atributos coinciden**.
  Como cada cara trae su propia normal/uv, un soup STL **nunca suelda** tal cual.
- Procedimiento obligatorio antes de fusionar:
  `deleteAttribute('normal')` + `deleteAttribute('uv')` → `mergeVertices(geo, 1e-4)`
  → `computeVertexNormals()`. Verificado: caja pasa de 36 a 8 vértices.
- Sin esto fallan la adyacencia por aristas (Fase 2: región/crear/suavizar/rellenar
  quedan inertes) y los booleanos Manifold (Fase 3+).
- `STLLoader` devuelve geometría **no indexada** (sopa). Toda la selección y la
  conversión a Manifold asumen geometría indexada y soldada tras la carga.
- three r169+: `TransformControls` **ya no es un `Object3D`** (ahora extiende
  `Controls`). A la escena se añade `controls.getHelper()`; añadir el control
  falla con `Object3D.add: object not an instance of THREE.Object3D`.
  `attach/detach/setMode/setSize/.object/dispose` siguen en el control.

## Manifold + Vite (WASM)

- El `.wasm` debe empaquetarse explícito, si no `locateFile` falla en producción:
  `import wasmUrl from 'manifold-3d/manifold.wasm?url'` +
  `setWasmUrl(wasmUrl)` (de `manifold-3d/lib/wasm.js`) antes de `getManifoldModule()`.
- Antes de `ofMesh`, llamar siempre al helper best-effort `mesh.merge()` para
  soldar aristas abiertas dentro de la tolerancia.
- Operar booleanos en **coordenadas de mundo**: clonar geometría +
  `applyMatrix4(mesh.matrixWorld)`; las piezas resultantes vuelven con
  transformación identidad.
- Semántica del encastre macho-hembra: el cortador de la hembra debe extenderse
  **hacia dentro** de la pieza (`depth + holgura`, huella expandida radialmente),
  no hacia fuera (un pin que protruye no intersecta la pieza y `subtract` no quita
  nada). Validación numérica que debe cumplirse: volumen del pin exacto
  (`A·2d`) e intersección `mitad-inferior-macho ∩ hembra ≈ 0`.

## three-mesh-bvh

- Parche global una sola vez: `computeBoundsTree`/`disposeBoundsTree` en
  `BufferGeometry.prototype` y `acceleratedRaycast` en `Mesh.prototype`.
- El `faceIndex` del raycast acelerado es el índice de triángulo: sirve de clave
  para selección, adyacencia y `triVerts`.
- `shapecast` con `intersectsBounds`/`intersectsTriangle` para el pincel esférico;
  para el resto basta iterar caras (100–200k caras son aceptables en un evento).
- **`smooth()` y el criterio de erosión:** «Suavizar» es erosión de la
  selección, una capa de borde por pasada. El criterio correcto es
  `selNeigh <= 2` (la cara conserva alguna arista sin compartir con otra
  seleccionada). El `<= 1` original **parecía funcionar pero era casi inerte**:
  solo pelaba esquinas sueltas y a la segunda pasada quitaba 1 cara. Medido
  sobre un casquete de esfera (2976 caras, 1488 seleccionadas), Junta
  1/2/3/5/10 quita: `<=1` → 49, 50, 50, 50, 50 · `<=2` → 125, 246, 363, 585,
  1070 (~120 por pasada, monótono). Sin selección **no hay borde** y `smooth`
  no quita nada: probar con la región completa da 0 y parece un bug.
- **Coste de `region()` (Fase 8, medido en `scripts/bench-region-hover.mjs`):**
  el flood fill escala con las caras, y **no** con las de la región. Esferas
  indexadas, 30° de sensibilidad, cara visible: 924 caras → p95 2.4 ms · 9 940 →
  p95 6.1 ms · 49 612 → p95 29.0 ms · 199 080 → **p95 159 ms**. Por eso el
  preview de hover tiene el techo `HOVER_MAX_FACES = 60 000`: por encima no se
  recorre la región y se resalta solo la cara bajo el cursor (raycast BVH O1).
- La caché de `SelectionManager` es **por `mesh.uuid`**, y guarda un `Set` de
  caras seleccionadas + un `Map` de adyacencia por malla: si una malla se
  descarta sin llamar a `forget()`, esa entrada queda huérfana para siempre.
  Por eso **toda** operación que destruye una malla debe llamar a
  `selection.forget(p.mesh)` **antes** de hacer `dispose()`: lo hacen
  `removePiece()` y `restoreSnapshot()` en `engine.ts`. Si añades una ruta
  nueva que reemplace mallas (corte, encastre, separar piezas), tiene que
  hacer lo mismo o la memoria creerá con cada deshacer/rehacer.

## Estructura de la geometría CSG

- `manifold-core.ts` = geometría ** pura** (conversión three↔Manifold,
  `buildPinSoup`, `expandSoupForClearance`, `extractBySelection`). NO importa el
  WASM (`?url`) ni el motor: se puede verificar headless.
- `manifold.ts` = arranque del WASM + API pública sobre `ThreeEngine`.
  **No** se puede importar en Node (usa `?url` y arrastra `engine.js`, que usa
  runes de Svelte). Regla: toda geometría verificable va al core.
- **«Aplicar corte» construye DOS sólidos y no se pueden reutilizar** (bug real
  corregido en la Fase 10): la pieza extraída mide exactamente `depth` y sin
  holgura; el cortador sobresale `eps` hacia fuera y baja `depth + c`,
  expandido radialmente `c`. Reutilizar una sola construcción hacía que la pieza
  extraída midiera `depth + c + eps` y **creciera con la holgura**: en un cubo
  de 20 mm con profundidad 2 la suma extraído+resto daba 8001.385 en vez de 8000. Medido ahora: 800.000 exacto en los tres casos.
- El `eps` (≈ `diagonal × 1e-4`) existe para que el booleano no encuentre
  caras coplanares con la superficie seleccionada.

## CDP: dos trampas que hacen mentir los tests

- **Foco perdido → los clics desaparecen en silencio.** Si aparece un target
  `browser_ui` en `/json/list` (típico `chrome://omnibox-popup`, la barra de
  direcciones), TODOS los `Input.dispatchMouseEvent` se pierden: el `pointerdown`
  no llega al DOM, la selección no cambia y el test «pasa» sin haber probado
  nada. **Comprobar targets no-`page` antes de fiarse de un resultado de clic.**
- **No asumir que el centro del lienzo está sobre la malla.** El encuadre
  (`fitCameraToObject`) no centra necesariamente la pieza. Buscar un píxel que
  impacte de verdad con el raycast del motor, no con coordenadas supuestas.
- Los scripts de verificación por CDP son **frágiles al orden**: cargar el
  modelo por `DataTransfer` + `DragEvent` sí funciona (sintético, el loader no
  distingue), pero escribir el STL a mano **exige el nº de triángulos en el
  offset 80**: sin él la malla carga con 0 vértices y todo lo que midas da 0.

## Verificación headless de la lógica geométrica

- Node 22.6+ carga los `.ts` del repo **sin transpilar** con
  `node --experimental-strip-types`, siempre que el módulo solo importe
  paquetes de `node_modules` (sin imports relativos con extensión `.js`).
  `selection.ts` cumple; `manifold.ts` y `engine.ts` no (importan `./engine.js`).
- Para los que no cumplen: `node_modules/.bin/esbuild` (viene con Vite)
  permite empaquetarlos a un `.mjs` temporal.
- Un script de verificación debe **importar el módulo real**, no reimplementar
  su lógica: al reimplementarla se puede "validar" un criterio y que luego el
  de verdad sea otro.
- Los scripts de verificación viven en `scripts/*.mjs` y son parte del repo.

## m3-svelte 7.x + Vite

- `vite.config.ts` necesita `functionsMixins({ deps: ['m3-svelte'] })` y la
  condición `style` para los CSS globales (`etc/styles.css`,
  `etc/recommended-styles.css`).
- **Crítico:** `resolve.conditions` en Vite 8 **reemplaza** las conditions por
  defecto (`defaultClientConditions = ["module","browser","development|production"]`),
  no las añade. Poner solo `['style']` hace que `svelte` resuelva a su build de
  **servidor** (`index-server`) y `mount()` falle en dev con
  `lifecycle_function_unavailable`. Forma correcta:
  `conditions: [...defaultClientConditions, 'style']` (importado de `'vite'`).
  Tras cambiarlo hay que **reiniciar** `pnpm dev` (y borrar `node_modules/.vite`).
- Definir en el tema propio la función que el snippet oficial aportaría:
  `@function --m3-density(--size) { result: var(--size); }`. Sin esto el plugin
  avisa `Unknown function` y deja `height: --m3-density(...)` inválido en el CSS
  (los botones pierden su altura).

## Formatos: 3MF además de STL (`threemf.ts`)

- El `ThreeMFLoader` de three **no resuelve la extensión production** (`p:path`
  a `3D/Objects/*.model`), que es lo que exportan Bambu/Creality/Prusa: con esos
  archivos falla. Se usa parser propio sin dependencias nuevas (fflate ya viene
  con three).
- El parser sigue componentes e items aplicando transforms acumulados
  (convención 3MF row-vector → `Matrix4.set(t0,t3,t6,t9, …)`, igual que three),
  respeta `unit` (a mm) e ignora `printable="0"`. Una pieza por objeto del plato.
- Cada pieza 3MF se **centra en el origen** (como los STL); se pierde la
  disposición relativa del plato. Materiales/colores del 3MF: ignorados (MVP).
- Para testear el parseo XML en Node se inyectó `DOMParser` de `@xmldom/xmldom`
  como devDependency **temporal** (añadir → test → `pnpm remove`); el parser solo
  usa `getElementsByTagName`/`childNodes`/`getAttribute` para ser compatible.

## Formatos: OBJ además de STL/3MF (`engine.loadOBJBuffer`)

- `OBJLoader.parse(texto)` triangula quads/ngons pero devuelve sopa **no
  indexada** con normal/uv por cara: soldadura obligatoria
  (`deleteAttribute normal/uv` → `mergeVertices(1e-4)`), igual que STL.
- Materiales `.mtl` y texturas (`.jpg`) **ignorados** (MVP, como 3MF): el
  diálogo/drag solo necesita el `.obj`; para impresión solo importa la geometría.
- Una pieza por malla del grupo (`o`/`g` → un `Mesh` hijo); con una sola malla
  la pieza conserva el nombre del archivo. Evidencia: estatua free3d
  (17348 quads → 34696 tris, 104088 → 17350 vértices, `Manifold NoError`,
  vol 202001, corte Y por centro → 17748 + 20370 tris).

## UI: iconos (regla)

- Solo iconos estándar de Material Design 3 vía
  `@ktibow/iconset-material-symbols` (nombres kebab: `move`, `rotate-right`,
  `expand`, `brush`, `gesture` ≈ lazo, `upload`, `fit-screen`, `download`,
  `output`, `restart-alt`, …). Verificar existencia en
  `node_modules/@ktibow/iconset-material-symbols/<nombre>.js` antes de importar:
  no todo existe (`lasso`, `clear`, `export` NO existen; usar `gesture`,
  `deselect`, `output`).
- Prohibidos emojis y SVG custom en la UI. Excepción: `shadcn.io/icons`
  (material-symbols) o packs similares solo si el icono M3 no existe.
- Los botones solo-icono llevan siempre `title` + `aria-label` en español.

## UI: toggles y atajos (verificado en Chromium headless por CDP)

- PROHIBIDO el patrón `Button label + input checkbox + onclick` para toggles:
  un clic físico dispara el handler **2 veces** (clic del label + sintético
  reenviado al checkbox que burbujea al label) y el toggle se activa+desactiva
  en el mismo clic (`clicks:2`, modo siempre nulo). Evidencia CDP con
  `Input.dispatchMouseEvent` trusted. Patrón correcto: `<button>` real con
  `aria-pressed` + cambio de `variant` (filled/tonal, filled/outlined) según
  estado (`src/lib/modes.ts`: `setTransformMode/setSelectionMode/clearModes`,
  usados por botones y atajos).
- Los radios X/Y/Z sí usan `label+input` pero SIN onclick (nativo + `onchange`):
  esos funcionan, no tocar.
- Atajos globales en `App.svelte` (`onKey`): V/R/S + 1/2/3 (mover/rotar/escala),
  B/W/L + 4/5/6 (pincel/región[w varita]/lazo), F (encuadrar), C (pívot),
  Escape (salir de modos), Ctrl/Cmd+O/S/E (importar/exportar todo/exportar
  activa). Ignorar si el foco está en input/textarea/select/contentEditable;
  ignorar combos con Alt. Todo botón con atajo lo indica en `title`.
- Tests CDP headless: Chrome está en `/usr/bin/google-chrome`; servir la app y
  usar `--remote-debugging-port` + WebSocket nativo de Node
  (ver `/tmp/opencode/cdp-verify.mjs`). Fijar viewport con
  `Emulation.setDeviceMetricsOverride` en la MISMA sesión (si no, las coords
  caen fuera del pliegue y los clics fallan como artefacto del test).

- NO usar `ListItem` de m3-svelte para filas con texto largo + acciones: fija la
  altura por nº de líneas (`lines-N`) y el texto que envuelve se pinta sobre la
  fila vecina. Usar filas propias (`.item` flex, altura auto, ellipsis,
  acciones con `margin-left: auto`). Verificado con captura: nombres 3MF largos
  con 4 iconos ya no se solapan.
- Topbar: el estado (`topstatus`) va ANTES del grupo derecho, que lleva
  `margin-left: auto` (anclaje real a la derecha; solo `flex: 1` en el estado NO
  basta: sin el margen los iconos quedan junto al grupo izquierdo). Orden:
  marca, importar/ver, estado (ellipsis), deshacer/rehacer/exportar.
- `pieceCounter` se incrementa SOLO en `addGeometry` (los loaders 3MF/OBJ no
  deben pre-incrementar: causaba saltos pieza-10/12/14/16). `clear()` reinicia a
  0; `restoreSnapshot` lo vuelve a subir (seguro con Deshacer). El id interno
  (`pieza-N`) ya no se muestra en la UI (solo nombre + nº de tris).

- El `ListItem` de m3-svelte pone `display: contents` en leading/trailing y el
  texto sin ellipsis: con nombres largos los botones de acción se recortan y el
  `input[type=color]` colapsa. Overrides obligatorios en `PieceList.svelte`:
  `.m3-container { padding/gap reducidos }`, `.body { min-width: 0 }`,
  headline/supporting con `nowrap + ellipsis`, `.actions { flex-shrink: 0 }`.
- Los `Card` hijos no deben fijar `min/max-width` si el aside es redimensionable:
  usan `width: 100%; min-width: 0` y el ancho lo manda `--side-w` del layout.
- Tras redimensionar el layout hay que llamar a `engine.resize()` explícito:
  el motor solo escucha `window.resize`, que no se dispara al arrastrar el
  splitter. Verificado: `pnpm check` 0 errores + `pnpm build` OK.
- Reset de sliders: `DEFAULTS` en `stores.svelte.ts`, botón ↺ (`restart-alt`,
  `Button size="xs"`) + `onauxclick` (botón central) y `onmousedown` que mata el
  autoscroll. `Slider` propaga `...extra` al `<input>`, pero el reset se
  implementa en el wrapper `.slider-row` (más robusto que atravesar el componente).

## Validación en navegador (Chrome + MCP)

- **Navegador estándar: Google Chrome** en `/usr/bin/google-chrome` (154.x). Las
  pruebas, capturas y trazas se hacen SIEMPRE con él, nunca con otro navegador
  ni con el perfil personal.
- `opencode.json` declara dos MCP de navegador, ambos con `--executablePath` /
  `--executable-path` a ese binario, `--isolated` (perfil temporal) y **headed**
  por defecto:
  - `chrome-devtools` (30 tools): consola, red, `evaluate_script`, trazas
    (`performance_start_trace`/`performance_analyze_insight`),
    `lighthouse_audit`, `take_heapsnapshot`. Sus tools de página exigen
    **`pageId` numérico**, que hay que sacar de `list_pages` (devuelve texto
    `"1: about:blank"`, no un objeto). `--viewport 1600x900` fija el tamaño de
    ventana: sin él las coordenadas de clic caen fuera del pliegue.
  - `playwright` (`@playwright/mcp@latest`, 25 tools): snapshot de accesibilidad,
    `browser_find`, `browser_drop` (arrastrar un `.stl`/`.3mf` al visor),
    `browser_run_code_unsafe` para lo que el snapshot no cubra. **Escribe sus
    artefactos en el cwd**: sin `--output-dir` deja `.playwright-mcp/*.yml`
    dentro del repo (también ignorado en `.gitignore`).
- `--autoConnect` de `chrome-devtools-mcp` **no usar**: exige el Chrome diario
  abierto con el puerto habilitado desde `chrome://inspect/#remote-debugging` y
  busca `~/.config/google-chrome/DevToolsActivePort`, que no existe. Para
  pegarse a una sesión ya abierta, `--browserUrl http://localhost:9222`.
- **Headed = GPU real; headless = software.** Headed da WebGL2
  `ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3090/PCIe/SSE2, OpenGL ES 3.2)`.
  Headless cae a SwiftShader (`--ozone-platform=wayland` no es compatible con
  Vulkan según el propio Chrome), `MAX_TEXTURE_SIZE` 8192 y avisos de fallback
  deprecado que se silencian con `--chromeArg=--enable-unsafe-swiftshader`.
  Para juzgar el render y el rendimiento del viewport: headed. Para smokes
  rápidos: headless (el SWM de Manifold y three no necesitan GPU).
- `--ozone-platform=x11` **rompe Chrome** en esta máquina: crash
  `g_main_context_pop_thread_default: assertion 'stack != NULL' failed` +
  `MESA-LOADER: failed to open dri … Permission denied`. No usarlo.
- El puerto de DevTools puede escuchar en una sola familia: Chrome/wayland en
  `[::1]:9222`, X11 en `127.0.0.1:9222`. Usar siempre `localhost`.
- Vite 8 en este entorno escucha solo en `[::1]`: usar `http://localhost:PUERTO`;
  con `127.0.0.1` el navegador da `ERR_CONNECTION_REFUSED`.
- Smoke de referencia (Chrome headless + CDP nativo de Node, sin librerías):
  carga ~515 ms, `canvas` con WebGL2 vivo, 26 botones, 0 errores de consola,
  captura PNG ~280 KB.
- `puppeteer-mcp` está **deprecado** en npm (_Package no longer supported_) y
  `@puppeteer/mcp` devuelve 404: no usarlos.

## Tutorialización (tour guiado con driver.js)

- Librería elegida: **`driver.js@1.8`** (cero dependencias, ~156 KB sin empaquetar,
  MIT). Descartados: `shepherd.js` (arrastra `@floating-ui/dom` + `deepmerge-ts`,
  más pesado) e `intro.js` (licencia AGPL/comercial dual, evitar).
- API verificada en `dist/driver.js.{mjs,d.ts}` (NO fiarse de memoria):
  `progressText` usa `{{current}}`/`{{total}}`; **no existe `closeBtnText`**
  (el cierre nativo es solo "×"); por defecto `overlayClickBehavior: 'close'` y
  `allowClose: true` (Escape/clic fuera también cierran).
- El botón **«Omitir»** exigido se inyecta a mano en `onPopoverRender`
  (`src/lib/tour.ts:injectSkipButton`, clase `.mesh-tour-skip` en el footer,
  llama a `driver.destroy()`); `onDestroyed` persiste
  `localStorage['mesh-slicer:tour-seen-v1'] = '1'`.
- Los pasos anclan a `[data-tour="upload|viewport|transform|selection|cut|pieces|export"]`.
  El anclaje necesita **caja propia**: `display: contents` deja al elemento sin
  rectángulo y driver.js no lo puede resaltar (usar flex inline en wrappers).
- Autoarranque una sola vez (700 ms tras montar, perfil fresco verificado por
  CDP); reapertura con botón (?) de la topbar (icono `info`, existe en el
  iconset) o tecla `H`. `pnpm check` 0 errores + `pnpm build` OK + smoke CDP
  (auto → Siguiente → Omitir → flag=1 → reapertura) en `/tmp/opencode/tour-verify.mjs`.
- OJO con `pkill -f '<patrón>'`: si el patrón aparece en la propia línea del
  shell, el shell se mata a sí mismo (SIGTERM). Para puertos usar `fuser -k PUERTO/tcp`.
  Para procesos Chrome usar el truco de corchetes (`pkill -f 'hist-prof[i]le'`),
  que no se automachea. Además: borrar el perfil de un Chrome EN EJECUCIÓN no
  lo mata (el puerto sigue ocupado y el siguiente Chrome muere en silencio):
  matar primero, verificar el puerto libre (`curl …/json/list`), y luego lanzar.

## Historial extendido (transformar + seleccionar + desplegable)

- Las instantáneas (`PieceSnapshot`) incluyen ahora `selected: number[]`;
  `SelectionManager.selectedFaces()/restore()` la serializan/restauran y
  `restoreSnapshot` la reaplica (antes la selección se perdía al deshacer).
- Publicación diferida para no contaminar con pasos vacíos: el gizmo guarda en
  `mouseDown` y publica en `mouseUp` solo si hubo `objectChange`
  (`Mover/Rotar/Escalar pieza` según `transform.mode`); los trazos de
  pincel/región/lazo guardan en `pointerdown` y publican en `pointerup` solo si
  cambió el conteo; `selOp` igual (compara antes/después).
- Cada entrada lleva `label`; `undo/redo` lo devuelven; `undoTo/redoTo` saltan
  N pasos. El `topstatus` es ahora un `<select class="history-select">` sutil
  DENTRO del grupo derecho (antes quedaba a la izquierda porque solo
  `.top-actions` lleva `margin-left: auto`): muestra el estado y lista
  Deshacer/ Rehacer hasta un punto; al elegir vuelve a `current`.
- Conteo de tris honesto (`triangleCount()` en `engine.ts`: con geometría
  indexada manda `index.count`, no `position.count`): un cubo de 12 tris y 8
  vértices mostraba "3 triángulos" en los 6 sitios (carga STL/3MF/OBJ, lista de
  piezas, corte). Verificado: cubo 20³ da 12.
- Verificación CDP (`/tmp/opencode/history-verify.mjs`, cubo STL sintético por
  drop): Importar → Región(2 caras) → Pincel(6) → undo 6→2→0 → redo → 6 →
  Mover (posX 0→5.05) → undo 0 → redo 5.05 → salto u:0 (0 piezas) → redo-all
  (1 pieza, sel 6). OJO: en mallas gruesas el pincel puede no pintar nada
  (aproximación por centroides, comportamiento correcto, no bug): el test usa
  Región (determinista) + pincel a tamaño 60.

- **Capturar la rueda ANTES de OrbitControls, no solo `preventDefault`.**
  OrbitControls escucha el `wheel` en el `<canvas>`, que es un **hijo** del
  contenedor. Un listener en fase de burbuja del contenedor se ejecuta
  DESPUÉS, así que la cámara ya había zoomeado y `preventDefault` no arreglaba
  nada (reportado: «Alt+rueda cambia el pincel Y hace zoom»). Solución:
  `addEventListener('wheel', fn, { passive: false, capture: true })` +
  `e.stopPropagation()`. El `removeEventListener` debe llevar **las mismas
  opciones** (incluido `capture`) o no lo quita.
- Con una herramienta de selección activa, el clic izquierdo queda para pintar.
  **`Mayús` + arrastrar** orbita sin pintar (`onPointerDown` sale pronto si
  `e.shiftKey`). El preview de hover se apaga con `e.buttons !== 0` para que no
  salte en cada fotograma mientras la cámara se mueve.

## 3MF: no existe `ThreeMFExporter` en three

El plan daba por hecho que three traía `ThreeMFExporter`. **Es falso** en
r186: `ls node_modules/three/examples/jsm/exporters/` solo tiene DRACO, EXR,
GLTF, KTX2, OBJ, PLY, STL y USDZ. Un 3MF es un **ZIP con XML**, así que se
genera a mano en `export3mf.ts` con el `fflate` que three ya trae vendorizado en
`three/addons/libs/fflate.module.js` (no es el paquete `fflate` del proyecto:
importarlo por nombre falla con MODULE_NOT_FOUND).

Estructura mínima válida: `[Content_Types].xml`, `_rels/.rels` y
`3D/3dmodel.model`. Colores con un `<basematerials>` y un `<base>` por color
distinto; cada `<object>` lo referencia con `pid`/`pindex`.
`displaycolor` **exige canal alfa** (`#RRGGBBFF`), si no algunos visores lo
rechazan.

**Un 3MF mal formado no da ningún error en el navegador**: se descarga bien y
el laminador lo rechaza en silencio. Por eso `scripts/verify-3mf.mjs` valida la
estructura, los índices de cada malla y los colores. Al escribir regex para
parsear el XML, **trocear por `<object` y sacar cada atributo por separado**: un
único regex con grupos opcionales sobre la etiqueta da `id` y `pindex`
equivocados porque los cuantificadores perezosos se saltan el grupo opcional.

## Rendimiento: por qué el CSG va en un Worker (no es opcional)

Medido con `scripts/bench-csg.mjs` sobre un escaneo real (llave inglesa,
`Spanner-stl.stl`: 300 000 triángulos, 15 MB), **en el hilo principal**:

| operación            | tiempo      |
| -------------------- | ----------- |
| convertir a Manifold | 1256 ms     |
| corte por plano      | 412 ms      |
| **extraer tapón**    | **3902 ms** |
| partir en dos        | 1271 ms     |

Un bloque de 3,9 s congela la UI y no hay preview ni cancelación posible.
**El Worker no es una optimización: es lo que hace la app usable con modelos
reales.** Verificado en navegador con el mismo fichero: el corte tardó 3119 ms
pero el hilo principal mantuvo fotogramas de 4,2 ms de mediana y 44,1 ms de
peor caso, con 0 errores de consola.

- `csg.worker.ts` = geometría (importa three + wasm, sin DOM).
- `csg-client.ts` = promesas, progreso y **fallback al hilo principal**. El
  fallback importa: el WASM en worker no se comporta igual en todos los
  navegadores, y una app lenta es mejor que una rota. Si el worker peta, se
  rechazan **todas** las promesas pendientes o la UI se queda en «Cortando…».
- La **petición va como copia**, no transferida: son ~5 MB y `structuredClone`
  los copia en ~5 ms frente a 3902 ms del booleano. Solo la **respuesta** se
  transfiere.
- `self.postMessage(msg, transfer)` en un worker no compila con la declaración
  global de TypeScript (lo tipa como `Window`, que exige `targetOrigin`):
  castear localmente en vez de meter la lib `WebWorker` en el tsconfig de la app.

## Trampa: NO pasar un `THREE.Mesh` falso al core

`bakedWorldGeometry` recibía un `mesh` y hacía `mesh.geometry.clone()
.applyMatrix4(mesh.matrixWorld)`. En el worker no hay escena, así que se
pasó `{ geometry: geo } as THREE.Mesh` y **`matrixWorld` era `undefined`**:
`applyMatrix4` reventaba con «Cannot read properties of undefined (reading
'elements')». Se cambió la firma a `(geometry, matrix)`. Si alguna vez se
finge un objeto three, comprobar que tiene **todos** los campos que se usan.

## Manifold: primitivas y sólidos (trampas al generar modelos)

- **`Manifold.cylinder` va a lo largo del eje Z, no del Y.** Para uno vertical:
  `.rotate(90, 0, 0)`. Sin la rotación, un «brazo» o una «pierna» sale tumbado
  en horizontal y la figura se deshace en varios sólidos sueltos.
- `cube(size, center)`: **sin `center` la caja va de 0 a `size` en cada eje**,
  no centrada. Con `center: true` sí queda centrada en el origen.
- **Dos volúmenes que solo se tocan en un punto siguen siendo sólidos
  separados.** Hay que **solaparlos** (2-3 mm) para que `decompose()` los dé
  como uno. Symptoma: `decompose()` devuelve más sólidos de los esperados.
  Diagnosticar con uniones incrementales (`acc.add(parte).decompose().length`)
  para ver en cuál se rompe.
- `genus()` sale **negativo** en sólidos con varios componentes (no es un
  error); en un sólido único conexo da 0 o más. No usarlo como comprobación de
  validez: usar `status()` y `decompose().length`.
- `trimByPlane(normal, offset)` conserva el lado **negativo** del plano. Para
  la otra mitad hay que invertir la normal **y** el offset.

## Corte por región: dos operaciones distintas, no una

Confundirlas fue el error de diseño más caro del proyecto (reportado por el
usuario: «se crea un capuchón en lugar de dividir la sección»):

- **«Aplicar corte» = partir en dos.** De la región se saca su centroide y su
  normal media (ponderada por área) y eso **define un plano**; la pieza se
  parte con `trimByPlane`. Medido: 2 mitades de 175943.2 / 122633.0 mm³ con
  deriva 0.00000%.
  La primera versión **extruía la silueta de la región a través del modelo** y
  era falsa: una franja estrecha se volvía una losa y partía un cacho
  (118595.8 / 1.3 mm³). Un plano ajustado divide donde el usuario ha apuntado.
- **«Extraer pieza» = sacar un tapón poco profundo** (`extractBySelection`).
  Para un detalle de otro color (unos ojos).
- Antes estas dos y «Crear encastre» compartían `buildPinSoup` y salían
  casi idénticas. **Cada botón debe decir en su texto qué hace**, o el usuario
  no sabe cuál pulsar.
- Pintar una superficie **cerrada** (una esfera entera) anula la normal media
  y no hay plano: hay que rechazarlo con un mensaje que lo explique.

## Flujo de trabajo del repo

- Commits **conventional por fase**: `feat(faseN): …`, `fix: …`, `chore: …`, `docs: …`.
- Antes de cada commit: `pnpm check` (0 errores) + `pnpm build` OK.
- La lógica geométrica (Manifold, three) se puede **verificar headless en Node**
  (`node --input-type=module -e …`): three y manifold-3d funcionan sin DOM.
  No dar por buena una operación booleana sin comprobar volúmenes/triángulos.
- Al editar con reemplazo exacto, si `oldString` termina en salto de línea hay
  riesgo de unir líneas: comprobar con `grep`/`read` después de ediciones
  delicadas (ya causó dos corrupciones menores en `ControlPanel.svelte`).

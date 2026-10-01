# Guía para agentes

## Proyecto y fuentes de verdad

- SPA estática con **Svelte 5 + TypeScript + Vite**, no SvelteKit. La geometría
  usa three, Manifold/WASM y un Worker; la UI usa m3-svelte.
- Leer `.ai/RULES.md` antes de cambiar el proyecto. `package.json`, el lockfile,
  el código, los tipos instalados y los tests prevalecen sobre los planes históricos.
- Responder en español, de forma concisa y objetiva.

## Conocimiento bajo demanda

`.ai/RULES.md` es un índice breve, no un manual completo. Antes de trabajar en
un dominio, cargar **solo las skills propias aplicables**:

- `slicer-geometry`: soldadura, Manifold, CSG, selección/BVH y mallas.
- `slicer-formats`: importación/exportación, STL/OBJ/3MF, límites y samples.
- `slicer-ui`: m3-svelte, responsive, menús, modos/gizmos, historial, tour y sesión.
- `slicer-browser-qa`: WebGL/DOM, interacción real, capturas y comprobación visual.
- `slicer-testing`: regresiones headless, fixtures y benchmarks del proyecto.
- `slicer-deploy`: build/WASM, preloads, Caddy, caché, CSP y publicación.

Ubicación estándar: `.agents/skills/<id>/SKILL.md`, con frontmatter `name` y
`description`. Usar el tool de skills cuando estén anunciadas; si la sesión
aún no las descubre, leer directamente el archivo de la skill necesaria.
No cargar todas ni sus referencias opcionales por rutina.

## Herramientas Svelte

Al crear, editar o analizar componentes `.svelte` o módulos `.svelte.ts/.svelte.js`:

1. Cargar las skills Svelte aplicables, además de `slicer-ui` si se toca UI del
   proyecto, y usar primero `list-sections` del MCP.
2. Revisar los `use_cases` y pedir con `get-documentation` las secciones relevantes.
3. Pasar cada archivo modificado por `svelte-autofixer`; corregir y repetir hasta
   no obtener incidencias ni sugerencias. Esto no sustituye `pnpm check` ni el lint.
4. Si las herramientas MCP no están disponibles, el CLI oficial permite
   `npx @sveltejs/mcp svelte-autofixer <archivo>` y la consulta de documentación.

No ofrecer ni generar enlaces de Playground para cambios escritos en el proyecto.
Para ejemplos independientes, pedir confirmación antes de usar `playground-link`.

## Registro de hallazgos

- **Obligación:** registrar las trampas reutilizables verificadas en la skill
  correspondiente, con fuente/ejecución, en el mismo cambio o un `docs:` posterior.
- `.ai/RULES.md` solo mantiene invariantes transversales y el índice. No volver
  a volcar allí los detalles de todos los dominios ni duplicar planes o tests.

## Pautas generales de trabajo

- **Evidencia antes que síntesis:** inspecciona archivos y tipos instalados
  (`node_modules/.../*.d.ts`) antes de afirmar cómo funciona una API. La
  documentación del plan puede estar desactualizada (ej.: nombre del paquete
  Manifold, método `subtract` vs `difference`).
- **Verificación por ejecución:** antes de cada commit deben pasar `pnpm check`,
  `pnpm test`, `pnpm lint` (ESLint + Prettier) y `pnpm build`. Añadir regresiones
  en Vitest junto al módulo real; no reimplementar la lógica dentro del test.
  La geometría/CPU se comprueba sin DOM siempre que sea posible, con números
  (volúmenes, triángulos, vértices, deriva). Los tiempos se miden con `pnpm bench`,
  no se usan como garantía de rendimiento universal.
- **Cambios pequeños y reversibles:** un commit conventional por unidad de trabajo
  (`feat(samples)`, `fix(ui)`, `chore`, `docs`; scopes de fase solo si corresponde).
  Usar la herramienta de patch del entorno y releer la zona editada; comprobar
  `git diff --check` para detectar errores de formato antes de finalizar.
- **Preferir editar a crear** y no generar archivos innecesarios. Tipar en
  TypeScript las fronteras UI ↔ three/Manifold.
- **Geometría:** reutilizar `weldGeometry()` en los loaders y operar el CSG en
  coordenadas de mundo. La lógica geométrica comprobable pertenece al core,
  no a los componentes ni al motor WebGL.
- **Rendimiento y UX:** enviar el CSG pesado mediante `runCsg()` al Worker.
  Ceder un frame y mostrar `LinearProgress`/`snackbar` no evita el bloqueo si
  después se ejecuta el booleano en el hilo principal. Conservar el fallback
  existente para los casos en que el Worker falla.
- **Verificación visual:** usar Chrome aislado y comprobar panel lateral estrecho,
  resoluciones pequeñas, nombres largos y cambio de pieza con cada gizmo activo.
  Producción (`https://slicer.ari.net.ar/`) sirve para verificar lo desplegado;
  los cambios locales se prueban en `pnpm dev` o `pnpm preview`.
- **Artefactos:** los STL originales del usuario no se versionan. Los ejemplos
  reproducibles viven en `samples/`; los scripts y capturas temporales de pruebas
  van en `/tmp/opencode`, no se consideran dependencias permanentes del repo.
- **Despliegue:** tras compilar para publicar, ejecutar `pnpm deploy:preloads`.
  Compilar o generar el snippet no despliega la app; no publicar sin autorización.

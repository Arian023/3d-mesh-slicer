# Reglas del proyecto (hallazgos duraderos)

Aprendizajes verificados durante el desarrollo. Actualizar este archivo cuando se
descubra algo que evite repetir errores. Ver `AGENTS.md` (obligación de registro).

## Stack real (corrige al PLAN.md)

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

## m3-svelte 7.x + Vite

- `vite.config.ts` necesita **ambas** cosas:
  `functionsMixins({ deps: ['m3-svelte'] })` y `resolve.conditions: ['style']`
  (los CSS globales `etc/styles.css` y `etc/recommended-styles.css` solo se
  exportan bajo la condición `style`; sin esto el build falla con
  `rolldown:vite-resolve`).
- Restricciones: NO se puede pasar `class` a los componentes; `LinearProgress`
  y progresos exigen prop accesible (`title` o `aria-labelledby`);
  `ListItem` usa snippets `{#snippet leading()}` / `{#snippet trailing()}`;
  `Button` modo etiqueta envuelve un `<input>` real.
- Los avisos `Unknown function --m3-density` del plugin durante el build son
  inocuos (el snippet de tema completo los definiría).

## Flujo de trabajo del repo

- Commits **conventional por fase**: `feat(faseN): …`, `fix: …`, `chore: …`, `docs: …`.
- Antes de cada commit: `pnpm check` (0 errores) + `pnpm build` OK.
- La lógica geométrica (Manifold, three) se puede **verificar headless en Node**
  (`node --input-type=module -e …`): three y manifold-3d funcionan sin DOM.
  No dar por buena una operación booleana sin comprobar volúmenes/triángulos.
- Al editar con reemplazo exacto, si `oldString` termina en salto de línea hay
  riesgo de unir líneas: comprobar con `grep`/`read` después de ediciones
  delicadas (ya causó dos corrupciones menores en `ControlPanel.svelte`).

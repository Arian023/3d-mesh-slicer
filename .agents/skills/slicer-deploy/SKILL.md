---
name: slicer-deploy
description: "Compilar, preparar o verificar el despliegue estático de 3D Mesh Slicer con Vite, Manifold/WASM, Worker, Caddy y Cloudflare Tunnel. Usar al tocar build, empaquetado WASM, manifiesto, preloads, caché, CSP o publicación en slicer.ari.net.ar."
---

# Build y despliegue del proyecto

**Preparar artefactos no autoriza publicar.** No copiar al servidor, recargar
servicios ni cambiar Cloudflare sin autorización explícita del usuario.

## Flujo

1. Leer [DEPLOY.md](../../../docs/DEPLOY.md), `vite.config.ts`,
   [Caddyfile.example](../../../deploy/Caddyfile.example) y la configuración
   efectiva del servidor si está disponible. El ejemplo no acredita producción.
2. Ejecutar `pnpm check`, `pnpm test`, `pnpm lint` y `pnpm build`.
3. Ejecutar **`pnpm deploy:preloads`** para el build que se vaya a publicar.
4. Probar `dist/` con las cabeceras efectivas: WASM, Worker, carga/corte/exportación
   y consola. Cargar `slicer-browser-qa` para las interacciones.
5. Solo con autorización, publicar los artefactos correspondientes y verificar
   la web pública, caché y hashes. No afirmar despliegue por haber compilado.

## Empaquetado

- Con pnpm 12, añadir o cambiar `packageManager` puede requerir actualizar
  también `packageManagerDependencies` del lockfile. Tras hacerlo, ejecutar
  `pnpm install --no-frozen-lockfile` y comprobar `pnpm install --frozen-lockfile`
  antes de dar por lista la CI. Verificado el 2026-10-18: sin regenerarlo falla
  con `ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE`.
- SPA estática: en runtime el servidor sirve archivos, no ejecuta CSG ni Node.
  Producción: `https://slicer.ari.net.ar/`.
- `manifold.wasm` requiere import explícito `manifold-3d/manifold.wasm?url` y
  `setWasmUrl(wasmUrl)` de `manifold-3d/lib/wasm.js` antes de `getManifoldModule`.
  Se inicializa en Worker y fallback de `csg-client.ts`, no en `manifold.ts`.
- Vite 8 usa rolldown: **`manualChunks` debe ser función**. El objeto causó
  `Invalid type ... Expected Function` y `manualChunks is not a function`.
  La función actual separa vendors three/UI/Manifold; tamaños/hashes cambian.
- Conservar `functionsMixins` y `defaultClientConditions + 'style'` de m3-svelte;
  cargar `slicer-ui` si se modifica resolución o tema.

## Manifiesto, caché y preloads

- La entrada del manifiesto es **`index.html`**, no `src/main.ts`.
  `scripts/gen-caddy-preloads.mjs` genera `deploy/preloads.snippet` desde
  `dist/.vite/manifest.json`; el snippet está ignorado, no se versiona.
- Regenerarlo para cada build publicado y no mezclarlo con otros hashes.
  Un snippet viejo pide assets inexistentes. Vite también inyecta `modulepreload`.
- Servir assets con hash como caché larga immutable y `index.html` con no-cache;
  servir WASM como `application/wasm`. Comprobar las cabeceras reales, no solo el ejemplo.
- Cloudflare Early Hints puede usar `Link rel=preload`; verificar requests,
  atributos/credenciales y caché en navegador antes de afirmar que se aprovecha.
- Para SPA, preservar fallback a `index.html` de rutas que no sean archivo.
  Publicar `dist/` no publica automáticamente `samples/`.

## CSP y auditoría

- La auditoría local histórica de `dist/` con cabeceras Caddy confirmó:
  `script-src 'self' 'wasm-unsafe-eval'` permite compilar Manifold sin `unsafe-eval`;
  `worker-src 'self'` permite CSG Worker; `style-src 'unsafe-inline'` lo requiere
  m3-svelte. No endurecer estas directivas sin repetir la prueba.
- La CSP del ejemplo no permite scripts de terceros. Servicios inyectados por
  el proxy pueden producir errores propios: distinguirlos de los del bundle.
  No relajar CSP solo para silenciar consola sin entender el recurso bloqueado.
- Los scripts antiguos de `/tmp/opencode` no son herramientas permanentes:
  reconstruir la auditoría con el build/cabeceras vigentes si ya no existen.
- Probar no solo `WebAssembly.compile`, también una operación Worker y la
  exportación recargada. Volumen negativo puede ser winding del fixture:
  diagnosticar orientación, no concluir inmediatamente que el WASM falló.

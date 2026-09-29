import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";

// Configuración SOLO de tests, aparte de `vite.config.ts` a propósito: la de
// la app lleva `functionsMixins` y las `conditions` de m3-svelte, que aquí no
// hacen falta y ralentizarían el arranque. Se mantiene el plugin de Svelte
// porque `stores.svelte.ts` e `history.svelte.ts` usan runes de Svelte 5.
export default defineConfig({
  plugins: [svelte()],
  test: {
    // Las pruebas de geometría y los tests de estado corren en Node: three y
    // manifold-3d no necesitan DOM. Solo los que tocan `DOMParser` (3MF) o el
    // `localStorage` del tour usan `happy-dom`/`jsdom` vía el comentario
    // `@vitest-environment` de cada fichero.
    environment: "node",
    include: ["src/**/*.test.ts"],
    // El WASM de Manifold y el parseo de 300k caras tardan: margen amplio para
    // que una máquina lenta no produzca falsos rojos.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Reutiliza las transformaciones entre ejecuciones: sin esto, cada `pnpm
    // test` vuelve a transformar three y manifold-3d desde cero (~2,5 s).
    fsModuleCache: true,
  },
});

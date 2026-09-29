import { svelte } from "@sveltejs/vite-plugin-svelte";
import { functionsMixins } from "vite-plugin-functions-mixins";
import { defineConfig, defaultClientConditions } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), functionsMixins({ deps: ["m3-svelte"] })],
  resolve: {
    // m3-svelte expone sus CSS globales bajo la condición "style".
    // OJO: esta lista REEMPLAZA a las conditions por defecto de Vite,
    // hay que conservarlas (module/browser/development|production) o Svelte
    // resuelve a su build de servidor (index-server) y `mount()` falla en dev.
    conditions: [...defaultClientConditions, "style"],
  },
  build: {
    // Manifiesto para `scripts/gen-caddy-preloads.mjs` (cabeceras Link con
    // los hashes reales → 103 Early Hints vía Cloudflare). Ver docs/DEPLOY.md.
    manifest: true,
    rollupOptions: {
      output: {
        // Trocear el bundle: los vendors cambian poco y quedan con caché
        // larga, mientras el chunk de la app (pequeño) cambia en cada
        // despliegue. No reduce los bytes totales, pero la segunda visita y
        // las descargas en paralelo sí mejoran; además Vite emite
        // `modulepreload` para estos chunks en el index.html.
        // OJO (Vite 8 = rolldown): `manualChunks` tiene que ser FUNCIÓN; con
        // objeto el build avisa "Invalid type" y luego revienta con
        // `manualChunks is not a function`.
        manualChunks: (id) => {
          if (id.includes("node_modules/three")) return "vendor-three";
          if (id.includes("three-mesh-bvh")) return "vendor-three";
          if (id.includes("node_modules/manifold-3d")) return "vendor-manifold";
          if (
            id.includes("node_modules/m3-svelte") ||
            id.includes("node_modules/driver.js") ||
            id.includes("iconset-material-symbols")
          ) {
            return "vendor-ui";
          }
          return undefined;
        },
      },
    },
  },
});

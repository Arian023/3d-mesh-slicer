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
});

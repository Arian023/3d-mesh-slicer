import { svelte } from '@sveltejs/vite-plugin-svelte'
import { functionsMixins } from 'vite-plugin-functions-mixins'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), functionsMixins({ deps: ['m3-svelte'] })],
  resolve: {
    // m3-svelte expone sus CSS globales bajo la condición "style"
    conditions: ['style'],
  },
})

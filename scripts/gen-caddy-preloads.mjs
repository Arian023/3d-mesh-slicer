// Genera `deploy/preloads.snippet` con los hashes reales del último build.
//
// Problema: Caddy no puede adivinar los nombres con hash de `dist/assets/*`
// para las cabeceras `Link rel=preload` (que Cloudflare convierte en 103
// Early Hints). Este script lee `dist/.vite/manifest.json` (activado en
// `vite.config.ts`) y escribe el snippet listo para `import` en el Caddyfile.
//
// Uso: `pnpm build && pnpm deploy:preloads`
//
// El snippet se genera, no se versiona (los hashes cambian en cada build).

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(
  readFileSync(join(root, "dist/.vite/manifest.json"), "utf8"),
);

/** Entrada del HTML (clave `index.html` con rolldown, `src/main.ts` con rollup). */
const entry =
  manifest["index.html"] ??
  manifest["src/main.ts"] ??
  Object.values(manifest).find((m) => m.isEntry);
if (!entry) {
  console.error("gen-caddy-preloads: no hay entrada en el manifiesto.");
  process.exit(1);
}

const links = [];
for (const css of entry.css ?? []) {
  links.push(`</${css}>; rel=preload; as=style`);
}
// El JS de la entrada lo carga el <script> del HTML; los chunks que importa
// (vendors) son los que adelanta el preload (coincide con los modulepreload
// que Vite ya inyecta en el index.html).
for (const chunk of entry.imports ?? []) {
  const file = manifest[chunk]?.file;
  if (file) links.push(`</${file}>; rel=preload; as=script`);
}

const out = [
  "# GENERADO por `pnpm deploy:preloads` — no editar a mano.",
  "# Se sirve con el index.html para que Cloudflare emita 103 Early Hints.",
  `header Link "${links.join(", ")}"`,
  "",
].join("\n");

mkdirSync(join(root, "deploy"), { recursive: true });
writeFileSync(join(root, "deploy/preloads.snippet"), out);
console.log(
  `gen-caddy-preloads: ${links.length} recursos → deploy/preloads.snippet`,
);
for (const l of links) console.log(`  ${l}`);

# Reglas transversales e índice de skills

Este archivo se lee siempre junto con `AGENTS.md`. Los detalles por dominio se
cargan **solo cuando la tarea los necesita**, desde `.agents/skills/`.

## Invariantes del proyecto

- SPA estática Svelte 5 + TypeScript + Vite, no SvelteKit. Geometría con three,
  `manifold-3d`/WASM y Worker; UI con m3-svelte. `package.json`, lockfile,
  código, tipos instalados y tests prevalecen sobre planes/comentarios históricos.
- Reutilizar `weldGeometry()` en importación y operar CSG en coordenadas de
  mundo mediante `runCsg()`. El core geométrico no depende de DOM/rendering.
- Validar resultados con números, no apariencia: un booleano plausible puede
  estar mal. Los tests importan el módulo real y viven junto a él.
- Antes de cada commit: `pnpm check`, `pnpm test`, `pnpm lint`, `pnpm build`.
  El total y las omisiones se consultan en la ejecución; no fijarlos aquí.
- No descartar trabajo ajeno ni publicar sin autorización. Commits conventional
  por unidad de trabajo. Releer patches y comprobar `git diff --check`.
- Los STL privados no se versionan; fixtures reproducibles en `samples/`.
  Artefactos temporales en `/tmp/opencode`, no dependencias del repo.

## Carga selectiva

Usar el tool de skills con el ID indicado. Si una skill local aún no aparece en
el catálogo de la sesión, leer directamente su `SKILL.md`; no cargar todas.
Las rutas de enlaces dentro de una skill son relativas a su directorio.

| Tarea                                                                   | Skill propia                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Soldadura, Manifold, CSG, planos, tapones, encastres, selección/BVH     | [slicer-geometry](../.agents/skills/slicer-geometry/SKILL.md)     |
| STL/OBJ/3MF, ZIP/XML, límites, exportación o ejemplos                   | [slicer-formats](../.agents/skills/slicer-formats/SKILL.md)       |
| UI m3-svelte, responsive, menús, modos/gizmos, historial, tour o sesión | [slicer-ui](../.agents/skills/slicer-ui/SKILL.md)                 |
| Chrome, WebGL, interacción física, capturas o comprobación visual       | [slicer-browser-qa](../.agents/skills/slicer-browser-qa/SKILL.md) |
| Regresiones headless, fixtures, Vitest o benchmarks                     | [slicer-testing](../.agents/skills/slicer-testing/SKILL.md)       |
| Build/WASM, manifiesto/preloads, Caddy, caché, CSP o publicación        | [slicer-deploy](../.agents/skills/slicer-deploy/SKILL.md)         |

Las skills propias complementan `vitest`, `chrome-devtools` y las skills Svelte
existentes: no duplicar sus manuales de APIs ni modificarlas como si fueran nuestras.
Las referencias de mediciones/plataforma son evidencia histórica y **opcionales**,
no requisitos universales ni archivos que deban cargarse en toda tarea.

## Mantener el conocimiento

- Nuevas trampas verificadas: actualizar **la skill del tema**, con fuente,
  comando/test o error observado, en el mismo cambio o un `docs:` posterior.
- Solo poner aquí invariantes transversales o entradas nuevas del índice.
  No reintroducir detalles de todos los dominios en `AGENTS.md`/este archivo.
- Las invariantes cubiertas por tests no necesitan repetir cifras aquí.
  No copiar planes, intenciones ni totales/tamaños/timings cambiantes.
- Mantener `SKILL.md` breve, `name` igual al directorio en kebab-case y una
  `description` que diga cuándo cargarla. Poner evidencia larga en `references/`
  y enlazarla desde la skill sin obligar a leerla por defecto.
- `pnpm lint` incluye las skills `slicer-*`; las cuatro skills de terceros
  están excluidas explícitamente en `.prettierignore` por sus bloques de ejemplo.

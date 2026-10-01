---
name: slicer-testing
description: "Diseñar y ejecutar regresiones de 3D Mesh Slicer con Vitest, pruebas headless de three/Manifold, benchmarks, fixtures STL/3MF y validación de snapshots. Usar al añadir tests, comprobar una corrección o investigar pérdidas de volumen y regresiones de rendimiento."
---

# Tests y evidencia del proyecto

Usar también `vitest` para APIs/configuración del framework; esta skill explica
el pipeline real, fixtures y límites de la verificación del proyecto.

## Flujo

1. Identificar la invariante y el módulo real que la implementa.
2. Añadir `*.test.ts` junto al módulo; importar su función, **no reimplementarla**.
3. Definir resultado cuantificable y casos negativos antes de concluir que funciona.
4. Ejecutar primero la regresión afectada y después la suite completa.
5. Si el cambio afecta DOM/WebGL/interacción, cargar `slicer-browser-qa`:
   las pruebas headless no acreditan el layout ni los clics físicos.

## Configuración y ejecución

- [vitest.config.ts](../../../vitest.config.ts) es independiente del build:
  entorno Node por defecto, plugin Svelte para runes, sin los mixins m3-svelte.
  No importar `.svelte.ts` directamente en Node sin transformación.
- `pnpm check` incluye `tsconfig.test.json`; mantener los tipos de Node fuera
  del tsconfig de la app. Leer fixtures con `readFileSync` es intencionado.
- El total de tests/omisiones lo da `pnpm test`; no fijarlo en documentación.
  Antes de cada commit: `pnpm check`, `pnpm test`, `pnpm lint`, `pnpm build`.
- Suites focalizadas: `pnpm exec vitest run src/lib/three/manifold-core.test.ts`
  (sustituir por el archivo realmente afectado).

## Geometría

- three y Manifold permiten verificar geometría sin DOM: volumen, tris, vértices
  antes/después de soldar, estado, componentes, intersección y deriva.
- El cuerpo de `describe` corre al **colectar**, antes de `beforeAll`. Si ahí
  se inicializa WASM, construir sólidos dentro del test o con helper perezoso.
- Comparar con una fórmula independiente cuando existe: cubos, casquetes,
  volumen del pin, suma de mitades sin holgura. Un booleano plausible puede estar mal.
- Comprobar bytes exportados/pipeline real con `samples.test.ts`, estructura
  XML de `build3mf` con `export3mf.test.ts` y componentes/transforms con `threemf.test.ts`.
  Usar DOM real, no regex, para XML; no retirar `@xmldom/xmldom`.
- `engine.test.ts` ejercita métodos del prototipo del motor sin constructor/renderer,
  con mallas y `TransformControls` **reales**. No simular una malla incompleta mediante cast.

## Fixtures y límites

- `node scripts/make-samples.mjs` genera y valida los STL actuales; si cambian,
  actualizar `samples/README.md` y `samples.test.ts`. Cargar `slicer-formats`.
- Escaneo externo: `MESH_SCAN_STL=/ruta/escaneo.stl pnpm test`. `scan.test.ts`
  se omite si no existe el archivo; la variable explícita selecciona esa ruta.
  No versionar STL privados para forzar el paso de la prueba.
- Parser 3MF: inyectar topes pequeños en tests para no reservar GiB de memoria.
  Un test del valor de una constante no demuestra que todos los loaders la apliquen.
- Snapshots: verificar selección, transformación, color/visibilidad y contratos
  de copia. Persistencia de sesión no equivale a persistencia del historial.

## Rendimiento

- Medir con `pnpm bench`; para CSG a escala:
  `MESH_BENCH_FACES=300000 pnpm bench` (por defecto 50 000 caras).
- No añadir umbrales de tiempo a tests funcionales: cambian por máquina.
  `csg-protocol.test.ts` contiene una excepción histórica amplia de 500 ms
  para detectar cambios de orden de magnitud; no extender ese patrón.
- Para justificar Worker o techo de hover, consultar las
  [mediciones](../slicer-geometry/references/measurements.md) solo si hace falta.
  Reproducir tiempos nuevos antes de usarlos como conclusión.

## Registrar la evidencia

Al informar: comando, casos cubiertos y datos reales. Si se descubre una trampa
reutilizable, actualizar la skill del tema con fuente/ejecución en el mismo cambio;
dejar `.ai/RULES.md` como índice breve. No duplicar valores ya mantenidos por tests.

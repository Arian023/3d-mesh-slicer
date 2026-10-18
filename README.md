# 3D Mesh Slicer

Aplicación simple para visualizar, seleccionar, cortar y generar encastres en modelos `.stl`, pensada para impresión 3D de piezas grandes: 
pintar regiones, rebanar por plano y crear uniones macho-hembra estancas listas para laminadores (Cura, PrusaSlicer, Bambu Studio).

**Demo:** [slicer.ari.net.ar](https://slicer.ari.net.ar/).

<p align="center">
    <img src="docs/1-vaso-2026-10.png" alt="Demo con modelo vaso" style="width: 100%; max-width: 800px;" />
</p>

## Stack

- **Svelte 5 + Vite + TypeScript**
- **UI:** `m3-svelte` (Material 3) + `@ktibow/iconset-material-symbols`
- **3D:** `three` (OrbitControls, TransformControls, STLLoader, STLExporter)
- **Selección:** `three-mesh-bvh` (raycasting acelerado)
- **Booleanos:** `manifold-3d` (WASM)

## Uso

Requisitos de desarrollo: **Node.js 22.12+** y **pnpm 12.6.0**.
El navegador necesita WebGL2. No se requiere autenticación, backend ni base de
datos de servidor. Instala pnpm con `npm install --global pnpm@12.6.0`.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

1. **Cargar:** arrastra un `.stl` o `.3mf` al visor o pulsa _Subir modelo_.
   Los `.3mf` de laminadores (Bambu/Creality/Prusa) se descomponen en una pieza
   por objeto del plato; cada pieza se centra en el origen (se descarta la
   disposición del plato) y los materiales/colores del 3MF se ignoran en el MVP.
2. **Transformar:** Mover / Rotar / Escala con el gizmo; _Centrar pívot_ recentra la geometría.
3. **Seleccionar:** elige Pincel (Shift+rueda ajusta el tamaño, Alt borra), Región (±° por normales) o Lazo (arrastra un polígono).
   Utilidades: Crear (dilatar), Suavizar, Rellenar, Invertir.
4. **Corte por plano:** eje X/Y/Z + offset respecto al centro → dos piezas estancas.
5. **Encastre:** con una selección pintada, _Crear encastre_ talla la hembra en la pieza (con holgura) y genera el macho como pieza aparte, 
   que encaja y deja espiga para la pieza contraria.
6. **Piezas:** mostrar/ocultar, aislar, combinar, cambiar color (una o varias a la vez), activar, borrar, descargar `.stl` individual o _Exportar todo_. 
   El botón 3MF (o `Ctrl+M`) baja todo en un archivo con los colores ya puestos.
7. **Historial:** Deshacer/Rehacer en la cabecera o con `Ctrl+Z` / `Ctrl+Shift+Z` (máx. 30 pasos).

<p align="center">
    <img src="docs/2-casa-2026-10.png" alt="Demo con modelo casa" style="width: 100%; max-width: 800px;" />
</p>

## Documentación

1. [`PLAN-2026-09-fases1-5.md`](docs/PLAN-2026-09-fases1-5.md) — plan original, conservado como historial.
2. [`PLAN-2026-09-fases6-14.md`](docs/PLAN-2026-09-fases6-14.md) — cierre de las fases 6–14 y decisiones que reemplazaron el plan original.
3. [`DEPLOY.md`](docs/DEPLOY.md) — despliegue estático con Caddy.

## Notas técnicas

- Al cargar se sueldan vértices (`mergeVertices` solo-posicional) para adyacencia y booleanos.
- **Todos los booleanos se ejecutan en un Worker**, no en el hilo principal. Es imprescindible en objetos complejos, 
   más que una optimización. En un escaneo real de 300 000 caras, extraer un tapón tarda ~3,9 s. Ver `.ai/RULES.md`.
- El WASM de Manifold se sirve empaquetado (`manifold.wasm?url` + `setWasmUrl`), en el hilo principal y en el worker.
- Las operaciones pesadas muestran `LinearProgress` y ceden frames para no congelar la UI.
- El 3MF se genera a mano (un 3MF es un ZIP con XML). **No existe `ThreeMFExporter` en three r186**; se usa el `fflate` que three ya trae vendorizado.
- Unidades: las del STL (habitualmente mm). Holgura 0–0.5 mm, relieve 0–10 mm.

## Verificar los cambios

```bash
pnpm check && pnpm test && pnpm lint && pnpm build
```

`pnpm test` ejecuta las pruebas de Vitest sin navegador: cubren la soldadura
de vértices, la selección y el erosionado del borde, los booleanos de Manifold
con volúmenes exactos, el parser y el exportador de 3MF, el historial, los
modos de herramienta y los STL de `samples/`. Están junto al módulo que
prueban, en `src/**/*.test.ts`, y también se typechean (`tsconfig.test.json`).

Para medir rendimiento (no falla, solo informa):

```bash
pnpm bench                        # CSG y coste del hover
MESH_BENCH_FACES=300000 pnpm bench  # a escala de un escaneo real (tarda)
```

Y con un STL real de fuera del repo (no se incluye; el `.gitignore` lo excluye):

```bash
MESH_SCAN_STL=/ruta/al/escaneo.stl pnpm test
```

La única verificación que sigue siendo manual es la de la UI en navegador
(Chrome + CDP o los MCP), porque necesita WebGL. Ver `.ai/RULES.md`.

GitHub Actions ejecuta check, tests, lint y build en cada push y pull request;
no publica la aplicación. La prueba de escaneo externo se omite si no se define
`MESH_SCAN_STL`.

## Privacidad y recuperación de sesión

La aplicación procesa los modelos en el navegador; no los envía a un servidor.
Guarda la última sesión en **IndexedDB** del dispositivo para ofrecer su
recuperación, y usa **localStorage** para recordar si se ha visto el tour.
La recuperación no incluye el historial de deshacer y no está garantizada si
se supera la cuota o el navegador impide el almacenamiento. Para borrar estos
datos, elimina el almacenamiento del sitio desde el navegador.

## Licencia

Este proyecto se distribuye bajo la licencia MIT. Consulta [`LICENSE.md`](LICENSE.md)
o su [traducción al español](LICENSE.es.md).
El modelo de terceros `samples/taza.stl` es CC0 1.0; véase [`samples/README.md`](samples/README.md).

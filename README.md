# 3D Mesh Slicer

SPA para visualizar, seleccionar, cortar y generar encastres en modelos `.stl`, pensada para impresión 3D de piezas grandes: pintar regiones, rebanar por plano y crear uniones macho-hembra estancas listas para laminadores (Cura, PrusaSlicer, Bambu Studio).

## Stack

- **Svelte 5 + Vite + TypeScript**
- **UI:** `m3-svelte` (Material 3) + `@ktibow/iconset-material-symbols`
- **3D:** `three` (OrbitControls, TransformControls, STLLoader, STLExporter)
- **Selección:** `three-mesh-bvh` (raycasting acelerado)
- **Booleanos:** `manifold-3d` (WASM; el plan original lo citaba como `@manifold3d/js`, nombre antiguo)

## Documentación

- [`PLAN.md`](PLAN.md) — plan vigente, fases 6+ (paridad con la herramienta de referencia).
- [`docs/PLAN-2026-09-fases1-5.md`](docs/PLAN-2026-09-fases1-5.md) — plan original, conservado como historial.

## Uso

```bash
pnpm install
pnpm dev
```

1. **Cargar:** arrastra un `.stl` o `.3mf` al visor o pulsa _Subir modelo_.
   Los `.3mf` de laminadores (Bambu/Creality/Prusa) se descomponen en una pieza
   por objeto del plato; cada pieza se centra en el origen (se descarta la
   disposición del plato) y los materiales/colores del 3MF se ignoran en el MVP.
2. **Transformar:** Mover / Rotar / Escala con el gizmo; _Centrar pívot_ recentra la geometría.
3. **Seleccionar:** elige Pincel (Shift+rueda ajusta el tamaño, Alt borra), Región (±° por normales) o Lazo (arrastra un polígono). Utilidades: Crear (dilatar), Suavizar, Rellenar, Invertir.
4. **Corte por plano:** eje X/Y/Z + offset respecto al centro → dos piezas estancas.
5. **Encastre:** con una selección pintada, _Crear encastre_ talla la hembra en la pieza (con holgura) y genera el macho como pieza aparte, que encaja y deja espiga para la pieza contraria.
6. **Piezas:** mostrar/ocultar, aislar, cambiar color, activar, borrar, descargar `.stl` individual o _Exportar todo_.
7. **Historial:** Deshacer/Rehacer en la cabecera o con `Ctrl+Z` / `Ctrl+Shift+Z` (máx. 30 pasos).

## Notas técnicas

- Al cargar se sueldan vértices (`mergeVertices` solo-posicional) para adyacencia y booleanos.
- El WASM de Manifold se sirve empaquetado (`manifold.wasm?url` + `setWasmUrl`).
- Las operaciones pesadas muestran `LinearProgress` y ceden frames para no congelar la UI.
- Unidades: las del STL (habitualmente mm). Holgura 0–0.5 mm, relieve 0–10 mm.

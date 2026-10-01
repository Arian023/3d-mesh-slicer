---
name: slicer-browser-qa
description: "Verificar o depurar en Chrome la UI y WebGL de 3D Mesh Slicer: carga de modelos, responsive móvil, panel estrecho, menús, gizmos, selección, atajos, historial, tour y consola. Usar cuando una prueba necesita DOM, renderer, eventos reales, capturas o mediciones visuales."
---

# Verificación de navegador del proyecto

Usar también `chrome-devtools` para la mecánica de sus herramientas. Esta skill
define los escenarios y las trampas específicos de la app, no nombres de APIs MCP.

## Preparar la sesión

1. Elegir **qué build** se prueba: `pnpm dev` para cambios locales o `pnpm preview`
   tras build. `https://slicer.ari.net.ar/` solo prueba lo ya desplegado.
2. Usar `/usr/bin/google-chrome` con perfil aislado, nunca el perfil personal.
   Consultar `opencode.json` y el catálogo actual de herramientas; sus nombres
   y total varían por versión.
3. Obtener el ID de página/tab y dirigir explícitamente cada llamada a él.
   Snapshot actualizado antes de usar UIDs; HMR puede invalidarlos.
4. Guardar capturas/scripts temporales en `/tmp/opencode`; no depender de
   scripts de otra sesión que casualmente sigan en ese directorio.
5. Si hace falta diagnosticar plataforma/GPU/foco CDP, leer
   [entorno y trampas históricas](references/environment.md); no cargarlo por rutina.

## Escenarios mínimos según el cambio

| Cambio                  | Comprobar                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| Importación/exportación | Abrir o arrastrar samples, nombre/tris, cortar, exportar y volver a cargar                    |
| Layout                  | Anchos 320, 375, 768, 1024, 1440; sidebar 240 y 560; nombres largos                           |
| Piezas/menús            | Nombre legible; cinco acciones; menú dentro del viewport, sin recorte por aside               |
| Accesibilidad de menú   | Foco inicial; flechas/Home/End; Escape vuelve al trigger sin apagar herramienta               |
| Gizmos                  | Activar Mover/Rotar/Escala y cambiar pieza **sin** alternar herramienta; gizmo en pieza nueva |
| Selección               | Región/pincel/lazo, hover, Alt+rueda sin zoom, Mayús+arrastrar sin pintar                     |
| Historial               | Importar → seleccionar → transformar → undo/redo y salto a punto; restaurar selección/gizmo   |
| Tour                    | Perfil limpio → Siguiente → Omitir → flag persistido; reapertura con ayuda/H                  |
| Sesión                  | Recarga recupera escena; no exigir pilas de historial persistidas                             |

No ejecutar todas las filas por defecto: elegir las afectadas y añadir una
prueba de integración de la operación cambiada. Tras pruebas destructivas de
escena, recordar que la sesión local puede haberse guardado en IndexedDB.

## Responsive medible

- Para móvil usar emulación o `Emulation.setDeviceMetricsOverride`, no solo
  resize de ventana: Chrome limitó una petición de 375 px a 500 px en esta máquina.
- Comprobar `innerWidth`, `document.documentElement.scrollWidth` y rectángulos
  de botones, textos y popovers; no dar por bueno el tamaño pedido al tool.
- Cambiar modo móvil puede recargar y activar `beforeunload` si hay modelos:
  resolver el diálogo antes de continuar. El aviso no es un fallo de navegación.
- El menú de acciones depende del ancho de **contenido del panel** (420 px),
  no del viewport. Probar estado compacto y los cinco iconos del panel ancho.

## Evitar pruebas que pasan sin interactuar

- Usar clics reales para toggles, foco y gizmos; una llamada al handler por JS
  no demuestra que el botón funcione con interacción física.
- No asumir que el centro del canvas impacta la pieza. El encuadre puede ser
  asimétrico: buscar una coordenada con raycast real.
- Un drop sintético `DataTransfer`/`DragEvent` sirve para el loader, pero no
  acredita manejo físico de puntero. Si se genera STL binario, incluir contador
  en offset 80: sin él se pueden cargar cero triángulos y medir todo a cero.
- En desarrollo existen `window.__slicerEngine` y `window.__slicerStore` para
  contrastar pieza activa, gizmo, modo y selección. No asumir que existen en producción.
- Para controles de modo comprobar estado y malla enganchada, no solo apariencia.
  El menú usa popover nativo: confirmar que la acción ocurrió y que se cerró.

## Cerrar la verificación

Revisar errores de consola y resultados **después** de las acciones; diferenciar
avisos de infraestructura de errores introducidos por el cambio. Registrar
escenario, build, viewport real y datos observados. No afirmar rendimiento GPU
real a partir de SwiftShader ni «producción validada» a partir de un servidor dev.

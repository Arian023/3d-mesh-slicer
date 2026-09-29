# 📄 Plan de desarrollo — 3D Mesh Slicer (fases 6+)

Continuación del plan inicial, que se conserva como historial en
[`docs/PLAN-2026-09-fases1-5.md`](docs/PLAN-2026-09-fases1-5.md). **Fases 1-5 están
completadas** (ver `README.md`); este documento cubre el salto a la paridad
funcional con la herramienta original de referencia y las mejoras de UX que de ahí se derivan.

> **Correcciones al plan original ya registradas en `.ai/RULES.md`:** el paquete
> es `manifold-3d` (no `@manifold3d/js`); los booleanos de instancia son
> `add`/`subtract`/`intersect`; `ofMesh()` **lanza** en mallas no estancas.

---

## 🎯 Objetivo

Cerrar la brecha funcional con la herramienta de referencia, priorizar por
valor/esfuerzo, y en paralelo **simplificar la UI**: hoy el panel lateral
muestra todos los controles siempre (transformar, selección, plano, encastre), lo
que satura la pantalla. El rediseño lo convierte en un **panel por pestañas
contextuales**, similar al panel inferior de los vídeos.

---

## 📊 Diagnóstico: cobertura actual

Leyenda: ✅ implementado · ⚠️ parcial · ❌ ausente

| Capacidad (referencia)                  | Estado | Nota                                  |
| --------------------------------------- | ------ | ------------------------------------- |
| Cargar STL / 3MF / OBJ                  | ✅     | + formatos extra sobre la referencia  |
| Seleccionar figura antes de editar      | ✅     | `activePieceId`                       |
| Mover / rotar / escalar                 | ✅     | `ControlPanel`                        |
| Región / Pincel / Lazo combinables      | ✅     | `selection.ts`                        |
| Alt+clic deseleccionar                  | ✅     | `erase = e.altKey`                    |
| Crecer / Suavizar / Rellenar repetibles | ✅     | falta slider **Junta**                |
| Exportar STL por pieza / todo           | ✅     | `export.ts`                           |
| Colorear piezas                         | ✅     | individual, no multi                  |
| Deshacer / Rehacer con historial        | ✅     | supera la referencia                  |
| Mostrar/ocultar/aislar pieza            | ✅     |                                       |
| **Hover: previsualizar región**         | ❌     | solo se pinta en `pointerdown`        |
| **Alt+rueda: sensibilidad + tamaño**    | ⚠️     | `Shift`+rueda, solo pincel            |
| **«Aplicar corte» por región**          | ❌     | **hueco central**                     |
| **Preview del corte (Profundidad)**     | ❌     |                                       |
| **Relieve (dropdown) + Invertir lado**  | ❌     |                                       |
| **«Separar piezas» (`decompose`)**      | ❌     |                                       |
| **Recolorar varias piezas**             | ❌     |                                       |
| **«Ensamblaje» (ver todo junto)**       | ❌     |                                       |
| **Combinar todo en un STL**             | ❌     |                                       |
| Exportar 3MF con colores                | ❌     | opcional, sin dependencia de terceros |

### Semántica de «Aplicar corte» (resuelta)

En el vídeo 2 el presentador corta los **ojos** de la cabeza y acto seguido dice
«puedes darle _mover_ y mueves directamente el ojo». En el vídeo 1 el resultado
es «Pared separada, lista para imprimir». Por tanto:

> La región seleccionada **se extrae como pieza independiente**, con la
> posibilidad de moverla después. `Prof` define el grosor de pared conservado en
> el corte, `Holgura` el juego, `Invertir lado` invierte el sentido del relieve.

Esto **no** es lo que hace `createTenonJoint` (`manifold.ts`), que genera un
encastre macho+hembra. Son dos operaciones distintas y ambas se conservan.

---

## 🧭 Decisiones de diseño

1. **Panel por pestañas contextuales** (petición explícita). Solo se muestran
   los controles de la pestaña activa. Ver sección «Rediseño de UI».
2. **Preview en dos niveles**: primero la geometría del _cutter_ (barata, sin
   booleano, feedback inmediato); el CSG real al aplicar. El Worker es una
   optimización de UX, **no un requisito de despliegue** — el bundle actual es
   estático y Caddy lo sirve sin más.
3. **Sin dependencias nuevas.** Todo lo propuesto se resuelve con `three`,
   `manifold-3d` y `three-mesh-bvh`, ya instalados.
4. **`Relieve` se diseña desde cero.** El desplegable nunca aparece abierto en
   ningún frame de los vídeos; se implementa el corte con los parámetros
   verificables (`Prof`, `Holgura`, `Invertir lado`) y `Relieve` queda como
   selector de perfil de borde, añadido al final.

---

## 🚀 Fases

### Fase 6 — Rediseño de UI: panel por pestañas

El mayor salto de usabilidad y el que condiciona las fases siguientes (cada
función nueva necesita un sitio donde vivir).

- Sustituir el `Card` único de `ControlPanel.svelte` por pestañas:
  **Mover** · **Seleccionar** · **Corte**.
- Solo la pestaña activa renderiza sus controles; el resto se desmonta.
- Estado de la pestaña en `stores.svelte.ts` (`uiTab`), por defecto
  «Seleccionar» si hay selección activa, si no «Mover».
- Colocación: barra de pestañas sobre el panel lateral actual. **No** migra al
  panel flotante inferior de los vídeos: el lateral con splitter ya funciona,
  es redimensionable y el vídeo es vertical (formato móvil), así que la
  comparación visual no es directa.
- `PieceList` se mantiene aparte, debajo, sin tabs (es una lista, no un modo).
- Los `data-tour` se re-ancolan a las pestañas para que el tour no se rompa.

**Criterio de aceptación:** cambiar de pestaña no deja controles de la anterior;
`pnpm check` + `build` + `lint` en verde; tour recorre las 3 pestañas.

---

### Fase 7 — Sensibilidad y «Junta» (cierre de la tabla ⚠️)

- `Alt`+rueda ajusta **tamaño y sensibilidad según la herramienta activa**
  (pincel → `brushSize`, región → `regionAngle`, lazo → grosor de trazo).
  Se acepta también `Shift` por compatibilidad con lo ya implementado.
- Slider **Junta**: nº de iteraciones de `smooth()` (1-10). Hoy `smooth` es
  binario y fija (`selection.ts:332`); se parametriza el umbral de vecinos.
- Atajos: `Alt`+clic ya es borrar; documentar en `title` de cada botón.

**Criterio de aceptación:** un mismo gesto de rueda cambia el parámetro que
corresponde a la pestaña activa; verifiable por CDP.

---

### Fase 8 — Hover de previsualización

- Raycast en `pointermove` (throttled a ~30 Hz) coloreando la región candidata
  con un color transitorio, revertido al salir de la malla.
- Solo en modo Región y solo si la cámara está quieta (evita coste mientras se
  orbita).
- Caché del hover por posición de puntero; no llama a `history`.
- Coste: `region()` es O(caras adyacentes). En mallas de 100k+ caras hay que
  medir; si molesta, limitar a Selection **por facetado** (nº máximo de caras).

**Criterio de aceptación:** mover el ratón previsualiza sin pintar; un clic
sigue pintando exactamente igual que antes (sin regresión).

---

### Fase 9 — `decompose()`: botón «Separar piezas»

Resuelve el caso de flexis que el presentador dice no saber arreglar (cabeza,
patas y cuerpo en un único archivo detectados como objetos separados).

- `Manifold.decompose()` existe en `manifold-3d@3.5.4` (`manifold.d.ts:1042`).
- `separatePieces(engine, id)`: convertir → `decompose()` → una pieza por
  sólido resultante, conservando nombre, color y transformación de mundo.
- Si `decompose()` devuelve 1, no hacer nada e informar («ya es un solo sólido»).
- Mismo patrón que `splitActiveByPlane`: coordenadas de mundo, `LinearProgress`.

**Criterio de aceptación:** sobre un modelo multi-parte, el nº de piezas
aumenta y la suma de volúmenes antes/después difiere < 0.1 %.

---

### Fase 10 — `splitBySelection`: «Aplicar corte» (feature central)

- Nueva función en `manifold.ts` junto a `splitActiveByPlane`.
- Reutiliza `buildPinSoup` (`manifold.ts:161`), que **ya sabe** generar un
  sólido extruido desde las caras seleccionadas, con tapas y paredes laterales.
- Semántica: la región seleccionada se extrae como pieza nueva; el resto queda
  como la pieza original. `Prof` = grosor de pared conservado; `Holgura` = juego;
  `Invertir lado` = invierte el sentido del relieve.
- Integra el booleano en el Worker (Fase 12) desde el principio.
- Es la operación que da nombre a la herramienta: es la que más valor aporta.

**Criterio de aceptación:** verificación numérica headless en Node — el volumen
de la pieza extraída + el de la restante ≈ volumen original; ambas `NoError`
y estancas; la pieza extraída es movible con el gizmo.

---

### Fase 11 — Preview del corte

- **Nivel 1 (inmediato):** renderizar la geometría del _cutter_ con material
  translúcido mientras se mueve `Prof`. Sin booleano, coste bajo.
- **Nivel 2 (al soltar):** CSG real en el Worker; si el resultado difiere del
  preview, se sustituye y se avisa con `snackbar`.
- El preview nunca entra en el historial; se limpia al cambiar de selección,
  de pestaña o pulsar Escape.

**Criterio de aceptación:** mover `Prof` actualiza la visual en < 100 ms sin
bloquear el hilo principal (verificable con traza de `chrome-devtools`).

---

### Fase 12 — Worker para CSG

- Extraer el motor geométrico a un módulo workerable; la UI principal nunca
  ejecuta `ofMesh`/`subtract` en el hilo principal.
- Protocolo messages tipados: `split` · `separate` · `joint`, con
  `onProgress` para el `LinearProgress`.
- Mantener el camino síncrono actual como _fallback_ si el Worker falla al
  cargar (WASM en worker no siempre compila igual en todos los navegadores).
- Verificar que `setWasmUrl` + `?url` siguen resolviendo bien en el bundle de
  producción (regla ya documentada en `.ai/RULES.md`).

**Criterio de aceptación:** la UI responde (hover, cámara, abortar) durante un
corte de 200k caras; `pnpm build` produce un bundle que sirve estático en Caddy.

---

### Fase 13 — Mejoras de pieza (nice to have)

- **Recolorar varias piezas** a la vez: multi-selección en `PieceList` + un
  único selector de color. Hoy el `<input type=color>` es por fila.
- **«Ensamblaje»**: mostrar todas las piezas a la vez y encuadrar el conjunto.
  Es basically «desaislar todo» + `fitCamera`; hay que decidir si es un botón
  propio o simplemente el estado por defecto cuando no hay aislamiento activo.
- **Combinar todo en un STL**: `Manifold.compose()` (obsoleto, usar `union`) o
  concatenación de geometrías si no hay intersección. Probar con números: el
  volumen del resultado debe coincidir con la suma si las piezas no se tocan.

**Criterio de aceptación:** cada botón con número verificable (volúmenes,
nº de piezas) o captura de pantalla.

---

### Fase 14 — Exportar 3MF con colores (opcional, último)

`ThreeMFExporter` de three cubre la geometría; lo costoso es el esquema de
materiales/colores de 3MF. No bloquea nada: se añade al final o se descarta.
Exportación STL ya cubre el caso de uso principal.

---

## 📋 Reglas de ejecución (de `AGENTS.md`)

- Antes de cada commit: `pnpm check` + `pnpm build` + `pnpm lint` en verde.
- La lógica geométrica se valida con scripts headless de Node (three y
  manifold-3d no necesitan DOM). **Exigir números**: volúmenes, nº de triángulos
  y vértices antes/después. No valen las impresiones.
- Un commit conventional por unidad de trabajo: `feat(faseN)`, `fix`, `chore`, `docs`.
- Tras ediciones con reemplazo exacto, releer la zona editada (un `oldString`
  que acaba en salto de línea puede unir líneas y corromper el archivo).
- Hallazgos duraderos (nombres de paquete obsoletos, APIs que lanzan, semánticas
  geométricas) → `.ai/RULES.md` en el mismo commit o en un `docs:` posterior.

---

## 🗂️ Estructura de `docs/`

- `docs/PLAN-2026-09-fases1-5.md` — plan original, conservado como historial
  (fases 1-5, completadas). No editar salvo para corregir errores factuales.
- `PLAN.md` (este fichero) — plan vigente, fases 6-14.

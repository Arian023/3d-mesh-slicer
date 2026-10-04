---
name: slicer-geometry
description: "Implementar o depurar geometría de 3D Mesh Slicer: soldadura, Manifold/WASM, CSG, cortes por plano o región, extracción, encastres, selección/BVH y generación de modelos STL. Usar al modificar el core geométrico, el Worker o el manejo de mallas del motor."
---

# Geometría y CSG del proyecto

## Flujo

1. Inspeccionar el módulo real y los tipos instalados; los planes históricos no
   son documentación de API. El paquete es `manifold-3d`, no `@manifold3d/js`.
2. Mantener geometría pura en el core y añadir una regresión numérica con Vitest.
3. Usar coordenadas de mundo en CSG y devolver piezas con transformación identidad.
4. Ejecutar el booleano pesado mediante `runCsg()` en el Worker, no desde la UI.
5. Comprobar estado, componentes, volumen, triángulos y conservación/pérdida de
   material según la holgura. Un resultado plausible no garantiza un booleano correcto.

## Mapa de implementación

- [manifold-core.ts](../../../src/lib/three/manifold-core.ts): conversión,
  `buildPinSoup`, extracción y ajuste/corte del plano; sin DOM ni imports `?url`.
- [manifold.ts](../../../src/lib/three/manifold.ts): API del motor; recoge buffers,
  llama a `runCsg` y reemplaza piezas. No importarlo como ESM independiente de Node.
- [csg-client.ts](../../../src/lib/three/csg-client.ts) y
  [csg.worker.ts](../../../src/lib/three/csg.worker.ts): arranque WASM y ejecución.
- [weld.ts](../../../src/lib/three/weld.ts) y
  [selection.ts](../../../src/lib/three/selection.ts): soldadura, BVH y selección.
- [selection-solid.ts](../../../src/lib/three/selection-solid.ts): cierre local
  de la superficie seleccionada y tapas reutilizadas por el preview y el CSG.

## Invariantes de malla

- En los loaders, reutilizar **`weldGeometry()`**. `mergeVertices` compara todos
  los atributos: normales/UV/color distintos impiden la soldadura posicional.
  Además cuantiza por rejilla; no equivale a comparar distancias euclídeas.
- La adyacencia necesita vértices soldados. Manifold puede aceptar sopa porque
  `geometryToManifold` usa `mesh.merge()` antes de `ofMesh`; no confundir ambas cosas.
- `ofMesh` lanza `ManifoldError` ante mallas no estancas: capturar la excepción,
  no confiar solamente en `status()` después. Los métodos de instancia son
  `add`, **`subtract`**, `intersect`; `difference` es estático.
- `bakedWorldGeometry(geometry, matrix)` exige una matriz real. No pasar
  `{ geometry } as THREE.Mesh`: falta `matrixWorld` y `applyMatrix4` revienta.
- Al destruir/reemplazar una malla, llamar a `selection.forget(mesh)` antes
  de `dispose()`. La caché se identifica por `mesh.uuid`.
- Contar triángulos con `triangleCount()`: si hay índice, manda `index.count / 3`,
  no `position.count / 3` (un cubo indexado sigue teniendo 12 triángulos).

## Tres operaciones diferentes

- **Aplicar corte**: la selección define un plano por centroide y normal media
  ponderados por área (`fitPlaneToFaces` → `splitThroughSelection`). Parte en dos;
  holgura 0 conserva volumen, holgura positiva retira una losa de ese grosor.
  No extruir la silueta pintada a través del modelo.
- **Extraer pieza / Región completa**: cerrar los contornos de la piel pintada
  (`closeSelectedSurface`, `wholeRegion` en protocolo Worker). Mantener las
  caras elegidas y triangulaciones locales con winding inverso en cada borde;
  intersectar el sólido cerrado con la base. No usar dirección de cámara ni
  normal media para extruir la región: llevaba paredes ajenas a la selección.
  Requiere pintar la piel completa, incluidos lados y cara posterior; no inferir
  automáticamente una parte desconocida desde una sola cara. El preview amarillo
  usa las mismas tapas y se acota en UI para no cerrar selecciones masivas en el
  hilo principal. La holgura se labra **solo junto a esas tapas**, no en toda la
  superficie externa. Evidencia: `manifold-core.test.ts`, manija conectada en dos
  puntos con pared detrás; regresión opcional `MESH_CUP_STL`/`coffe-cup.stl`.
- **Tapón superficial** conserva la profundidad limitada. Construir
  dos sólidos: tapón exacto de profundidad `depth`, sin holgura; cortador con
  extensión exterior `eps`, profundidad `depth + c` y expansión radial `c`.
  Reutilizarlos hacía crecer el tapón con la holgura. `eps = max(1e-3, diagonal * 1e-4)`
  evita caras coplanares en el booleano.
- Intersectar también el tapón con la base: devolver su extrusión directamente
  fabricaba material fuera de superficies curvas. Es una capa/relieve, no una
  alternativa para extraer todo el interior de una manija. No versionar STL privado.
- **Encastre**: el cortador de la hembra debe penetrar en la pieza, no sobresalir
  solo hacia fuera. Validar volumen del macho (`A * 2d`) e intersección macho/hembra.

Una superficie cerrada o banda de 360° puede cancelar la normal media: rechazar
la selección degenerada **para el plano/tapón**, no para Región completa, que no
depende de esa normal. El plano debe atravesar el sólido; una cara exterior
plana puede dar un plano tangente. La altura de un casquete es `h = r - y`, no `y`;
su volumen es `πh²(3r-h)/3`.

## Semántica Manifold y primitivas

- **`trimByPlane` conserva el lado positivo**, en la dirección de la normal.
  Cubo centrado de 20 mm, normal `[0,1,0]`, offset 5: Y 5..10 y 2000 mm³.
  `splitByPlane` devuelve primero ese lado, luego el otro (6000 mm³).
  Invertir normal **y** offset para el otro lado. El comentario «NEGATIVO» aún
  presente en `splitThroughSelection` está obsoleto: no cambiar los offsets
  `+ c/2`, que sí retiran la losa con la semántica positiva.
- `cylinder` se extiende en Z. Rotación de **-90° en X** dirige +Z hacia +Y;
  +90° lo dirige hacia -Y. El signo importa si los radios superior/inferior difieren.
- `cube(size)` ocupa 0..size; usar `center: true` si debe estar centrada.
- Volúmenes tangentes en un punto pueden quedar desconectados. Solaparlos y
  diagnosticar `decompose().length` tras uniones incrementales.
- `genus()` negativo puede indicar varios componentes, no invalidez. Usar
  `status()`, `decompose()` y volumen; volumen negativo también puede ser winding invertido.
- En la taza, reintersectar el resto con un subconjunto derivado de la misma base
  dio volumen mayor que el propio subconjunto por superficies coplanares. Para
  verificar material conservado lejos del corte, comparar ambos con el **mismo
  `trimByPlane`** y comprobar además conservación de volumen y disjunción entre
  las dos piezas. Fuente: regresión de taza en `manifold-core.test.ts`.

## Selección y rendimiento

- Instalar el parche BVH una sola vez; `faceIndex` identifica el triángulo.
- El pincel reduce candidatos con `shapecast` y acepta por distancia exacta
  punto-triángulo en mundo; considerar la escala en el radio local conservador.
  Región compara normales con la **semilla**, no solo vecinos: comparar vecinos
  propagaba la selección por toda una esfera suave. `selection.test.ts` cubre
  triángulos grandes, escala no uniforme y límite angular de la región.
- No pintar colores en vértices soldados para representar caras: sangran hacia
  vecinos y dependen del orden de recorrido. `SelectionManager` dibuja una
  capa hija no indexada con solo las caras seleccionadas/hover, sin raycast;
  `forget` debe retirar y liberar esa capa (`selection.test.ts`).
- `smooth()` erosiona el borde con `SMOOTH_EDGE_NEIGHBOURS = 2`; con 1 era inerte.
  Selección vacía o de toda una malla cerrada no tiene borde que erosionar.
- Respetar `HOVER_MAX_FACES`: por encima, resaltar solo la cara bajo el cursor,
  no ejecutar el flood fill de región en cada evento.
- Peticiones al Worker como **copias**; solo respuestas transferidas. Conservar
  el contrato de `geometryToBuffers` para no vaciar geometría de la escena.
- Si el Worker falla, rechazar pendientes; las siguientes llamadas usan el fallback,
  no hay reintento automático de las operaciones pendientes. Ceder un frame o
  mostrar progreso no vuelve asíncrono un booleano ejecutado en el hilo principal.
- En el Worker, tipar localmente `postMessage` con transferencias; no añadir
  globalmente `WebWorker` al tsconfig de la app para resolver su firma.

## Verificación

Ejecutar las regresiones de `manifold-core.test.ts`, `weld.test.ts`,
`selection.test.ts`, `csg-protocol.test.ts` y, si se toca el motor, `engine.test.ts`.
Para benchmarks y pruebas sin WebGL, cargar `slicer-testing`.
Leer [mediciones históricas](references/measurements.md) **solo** para justificar
decisiones de rendimiento o reproducir fallos antiguos; no son umbrales de tests.

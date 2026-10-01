---
name: slicer-formats
description: "Trabajar con importación/exportación STL, OBJ y 3MF en 3D Mesh Slicer, fixtures de samples, validación de archivos, unidades, transformaciones, materiales y límites de seguridad. Usar al cambiar loaders, exportadores, parser ZIP/XML o modelos de ejemplo."
---

# Formatos, ejemplos y límites del proyecto

## Flujo

1. Leer el loader/exportador real y sus tests antes de usar APIs de three.
2. Validar tamaño antes de leer el archivo; capturar errores por archivo.
3. Reutilizar `weldGeometry()` en importación; para geometría, cargar `slicer-geometry`.
4. Probar el archivo exportado con el parser real, no solo su malla de origen.
5. Si se cambia un formato o fixture, actualizar documentación y tests a la vez.

## Importación

- [engine.ts](../../../src/lib/three/engine.ts) despacha STL/3MF/OBJ con
  `loadModelFile`. `STLLoader` devuelve sopa con normales, sin UV; OBJ también
  puede traer UV. Soldar por posición mediante el helper compartido.
- `STLLoader.parse` puede lanzar `RangeError` con buffers cortos o corruptos;
  el motor traduce el error y rechaza geometría vacía. La UI captura errores por
  archivo y solo publica «Importar modelo» si se importó alguna pieza.
- OBJ se triangula, hornea transformaciones y genera una pieza por malla `o`/`g`.
  Con una sola malla, usar el nombre del archivo. `.mtl` y texturas se ignoran.
- El parser propio [threemf.ts](../../../src/lib/three/threemf.ts) resuelve la
  extensión production `p:path` a modelos externos en `3D/Objects/`; no volver
  al `ThreeMFLoader` de three sin comprobar ese caso.
- 3MF respeta unidades en mm y `printable="0"`, aplica transforms acumulados
  y expande componentes. Cada malla importada se centra en origen: se pierde
  la disposición del plato. Los materiales/colores de entrada se ignoran.
- Matriz 3MF: `m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32`.
  La traslación está en índices **9–11**; seguir `parseTransform3MF`, no improvisar
  el orden row-vector/`THREE.Matrix4`.
- `pieceCounter` aumenta una vez por pieza: `loadSTLBuffer` para STL y
  `addGeometry` para otras rutas. No pre-incrementar en los loaders OBJ/3MF.
  `clear()` reinicia el contador y la restauración lo sube según los IDs.

## Exportación

- `STLExporter.parse({ binary: true })` devuelve **DataView**: escribir con
  buffer, byteOffset y byteLength; `Buffer.from` sobre el objeto puede quedar vacío.
  En STL binario, el contador de triángulos va en offset 80; longitud `84 + 50N`.
- three r186 no trae `ThreeMFExporter`. [export3mf.ts](../../../src/lib/three/export3mf.ts)
  genera ZIP/XML con fflate vendorizado de `three/addons/libs/fflate.module.js`,
  no con un paquete independiente `fflate`.
- 3MF mínimo: `[Content_Types].xml`, `_rels/.rels`, `3D/3dmodel.model`.
  Estructura **`object > mesh > vertices/triangles`**, no vértices directamente
  bajo `object`. Colores en `basematerials`, referencias `pid/pindex` y
  `displaycolor="#RRGGBBFF"` con alfa.
- La descarga puede funcionar aunque el laminador rechace el XML. Probar
  `build3mf()` con DOM/XML real: jerarquía, índices, materiales y escapado.
  Evitar regex para parsear XML. `@xmldom/xmldom` es una dependencia permanente
  de tests; el parser recorre `childNodes`/`localName`/atributos.

## Límites reales, no promesas de seguridad

Fuente: [limits.ts](../../../src/lib/three/limits.ts), `parse3MF` y los loaders.

- Todos los archivos: `checkUploadSize(file.size, name)` antes de
  `arrayBuffer()`/`text()`, máximo 300 MiB.
- Constantes adicionales: 1 GiB descomprimido 3MF, 256 piezas y 5 M tris/pieza.
  3MF limita piezas/triángulos; OBJ limita piezas **después** de parsear/soldar.
  **STL/OBJ no aplican actualmente `MAX_TRIS_PER_PIECE`.**
- `parse3MF` ejecuta **`unzipSync` antes de sumar tamaños descomprimidos**.
  El límite se aplica antes de decodificar XML, pero no evita la reserva de
  memoria de una zip-bomb durante la expansión. No documentarlo como defensa completa.
- El parser acepta límites inyectables para tests y comprueba vértices durante
  `parsePart`, antes de acumular arrays enormes.
- `normZipPath` normaliza `.`/`..` léxicamente. Todo vive en memoria y se busca
  por clave exacta; una ruta que escape debe fallar por parte inexistente.

## Ejemplos STL

- Vigentes: `samples/casa.stl`, `faro.stl`, `pinguino.stl`; los ejemplos antiguos
  `figura`, `flexi` y `corte` se eliminaron. Ver [README](../../../samples/README.md).
- Regenerar con `node scripts/make-samples.mjs`. El generador valida los bytes
  exportados: un sólido, cortes X/Y/Z y conservación del volumen.
- STL binarios centrados, **Y vertical**, dimensiones interpretadas en mm
  (STL no almacena unidades). Son sólidos conexos, no fixtures multipartes.
- `samples.test.ts` pasa los archivos por `STLLoader` → soldadura → BVH/selección
  → Manifold y comprueba dimensiones, contador y cortes.
- Los STL del usuario están ignorados; solo se versionan los ejemplos reproducibles.

## Comprobación final

Ejecutar `threemf.test.ts`, `export3mf.test.ts`, `limits.test.ts` y
`samples.test.ts` según lo modificado; comprobar carga/corte/exportación en
navegador cuando se cambie la integración con el motor o la UI.
`limits.test.ts` verifica constantes/tamaño, no garantiza cobertura de todos los loaders.

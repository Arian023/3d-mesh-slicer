# Evidencia histórica de geometría y rendimiento

Medidas de sesiones anteriores del proyecto, no garantías para otra máquina.
Las regresiones funcionales en los tests son la fuente vigente de invariantes.

## Soldadura y erosión

- STL cargado con normales: fusión ingenua 36→24 vértices en una caja, en vez
  de 8; esfera 2160→1488 en vez de 362. El atributo normal impedía soldar por posición.
- `smooth <= 1` pelaba 0 caras del casquete; `<= 2` pelaba 48 por pasada con
  la malla soldada. Las cifras antiguas 125/246/363/585/1070 provenían de una
  costura UV sin fundir, no del pipeline real. Ver `selection.test.ts`.

## Flood fill de región

Medido con `region-hover.bench.ts`: 924 caras → 0,17 ms; 9940 → 3,1 ms;
49 612 → 22 ms; 199 080 → 35 ms de media. El preview de cara suelta a esa
escala dio 0,004 ms. Esto motivó el techo de 60 000 caras para hover de región.
Consultar la constante y el benchmark reales si se cambia el umbral.

## CSG sobre escaneo real

Referencia externa: `Spanner-stl.stl`, 300 000 triángulos, 15 MB.

| Operación en hilo principal | Tiempo  |
| --------------------------- | ------- |
| Conversión a Manifold       | 1256 ms |
| Corte por plano             | 412 ms  |
| Extraer tapón               | 3902 ms |
| Partir en dos               | 1271 ms |

Con Worker, el corte tardó 3119 ms pero el hilo principal mantuvo frames
de 4,2 ms de mediana y 44,1 ms de peor caso. Una copia por `structuredClone`
de unos 5 MB tardó unos 5 ms: no compensaba transferir los buffers de origen.

Para medir nuevamente: `MESH_BENCH_FACES=300000 pnpm bench`; el benchmark
usa 50 000 caras por defecto. El escaneo no forma parte del repo: para
la integración usar `MESH_SCAN_STL=/ruta/modelo.stl pnpm test`.

## Fallos geométricos que parecen resultados válidos

- Reutilizar el tapón como cortador lo hacía crecer con holgura y sobresaliente:
  una caja de 20 mm daba suma de volúmenes 8001,385 en vez de 8000 mm³.
  Lo importante hoy es la independencia del tapón respecto a la holgura,
  comprobada en `manifold-core.test.ts`.
- Extruir una franja estrecha para «Aplicar corte» daba 118595,8 / 1,3 mm³,
  en vez de dos mitades: la selección debía definir un plano, no una losa.
- `trimByPlane([0,1,0], 5)` sobre un cubo centrado de lado 20 conservó
  Y 5..10 y 2000 mm³ en Manifold 3.5.4. Esta ejecución corrigió la regla
  histórica errónea que decía «lado negativo».

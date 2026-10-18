# Modelos de ejemplo

Tres modelos originales y reconocibles para practicar cortes de impresión 3D:

| Archivo        | Modelo                                                     | Tamaño X × Y × Z (mm) |
| -------------- | ---------------------------------------------------------- | --------------------- |
| `casa.stl`     | Casa con tejado a dos aguas, chimenea, puerta y ventanas.  | 96 × 105 × 81         |
| `faro.stl`     | Faro con escalones, balcón y linterna con cubierta cónica. | 68 × 163 × 68,5       |
| `pinguino.stl` | Pingüino con ojos, pico, barriga, aletas y patas.          | 76 × 116 × 69         |

Son STL binarios, cada uno con **un único sólido cerrado**, centrados en el
origen y con **Y como eje vertical**, igual que el visor.
Las dimensiones se interpretan en milímetros (STL no almacena unidades).
En un laminador con Z vertical, gira el modelo 90° sobre X y apóyalo en el plato.

- **Casa:** separar el tejado del cuerpo o dividir la fachada en dos.
- **Faro:** cortar la torre en tramos para practicar ensamblajes y encastres.
- **Pingüino:** separar cabeza y cuerpo, o extraer detalles para otro color.

Son maquetas macizas, no una vivienda hueca ni un faro funcional. Según la
orientación y el corte, los salientes pueden necesitar soportes al imprimir.

Para regenerar los tres archivos:

```sh
node scripts/make-samples.mjs
```

El generador vuelve a leer los STL exportados con `STLLoader`, comprueba que
Manifold los acepta como un sólido y ensaya cortes centrales en X, Y y Z,
con conservación del volumen (tolerancia relativa de 0,0001 %).

---

Se incluye también modelo `taza.stl`, [diseñado por Tim (@staengle_3222999) y publicado en Printables](https://www.printables.com/model/1332702-modern-coffee-cup-3d-printable-design).
Este archivo se distribuye bajo [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/),
según la página del autor, y no bajo la licencia MIT del código del proyecto.

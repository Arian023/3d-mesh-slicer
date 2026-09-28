> **⚠️ Documento histórico.** Este es el plan original (fases 1-5, ya
> completadas) y se conserva solo como registro. El plan vigente es
> [`../PLAN.md`](../PLAN.md). Las inexactitudes que se detectaron al ejecutarlo
> (nombre del paquete de Manifold, nombres de métodos) están corregidas y
> documentadas en `.ai/RULES.md`.

# 📄 Prompt de Desarrollo: Web App para Corte y Encastre de Modelos 3D (3D Mesh Slicer)

## 📌 Contexto y Objetivo

Se requiere construir una aplicación web SPA (Single Page Application) moderna para visualizar, pintar/seleccionar caras, rebanar y generar encastres en archivos 3D (`.stl`) para facilitar la impresión 3D en piezas grandes.

Funciones básicas de la aplicación:

1. Carga de modelos STL.
2. Selección/Pintado de regiones del modelo 3D usando herramientas de Pincel, Lazo y Región mediante raycasting acelerado por BVH.
3. Operaciones de corte por plano o por región seleccionada con cálculo de holguras (tolerancias) y relieve (clavijas/encastres) manteniendo el sólido sellado (_watertight_).
4. Exportación independiente de cada pieza cortada a formato STL.

---

## 🛠️ Stack Tecnológico y Dependencias

- **Framework Frontend:** Svelte + Vite
- **Sistema de Diseño y UI:** `m3-svelte` (Material 3 para Svelte) + Icons (`@material-design-icons/svg` o equivalente SVG)
- **Visualización 3D:** `three` (Three.js) con `OrbitControls`, `TransformControls`, `STLLoader`, `STLExporter`.
- **Indexación Espacial y Raycasting (Pincel/Lazo):** `three-mesh-bvh`
- **Motor Geométrico y Booleans CSG (Corte / Encastres / Watertight):** `@manifold3d/js` (Manifold compilado en WebAssembly para rendimiento nativo)

```bash
pnpm install svelte m3-svelte three three-mesh-bvh @manifold3d/js
pnpm install -D @types/three vite

```

---

## 📋 Requerimientos de Usuario (Features MVP)

### 1. Visor 3D e Interfaz

- Carga de archivos `.stl` vía Drag & Drop o botón de subida.
- Cuadrícula de referencia (_GridHelper_) e iluminación adecuada para inspección de superficies.
- Gizmo de transformación (Mover, Rotar, Escalar, Centrar Pívot) usando `TransformControls`.
- Panel lateral flotante / Inferior estilizado con **Material 3** usando `m3-svelte` (Sliders para parámetros, botones de acción, lista de capas/piezas).

### 2. Sistema de Selección y Pintado de Malla

- **Modos de selección:**
- **Región:** Detecta zonas continuas según sensibilidad de ángulos entre normales de caras.
- **Pincel:** Permite pintar triángulos en la malla con tamaño de pincel ajustable.
- **Lazo:** Selección por trazado de polígono sobre la pantalla.

- **Modificadores de selección:**
- `Alt + Clic / Rueda` para deseleccionar o ajustar tamaño/sensibilidad.
- Botones de asistencia: **Crear** (dilatar selección), **Suavizar** (suavizar bordes de la selección), **Rellenar** (cerrar huecos en la selección de caras).

### 3. Motor de Corte y Geometría

- **Corte por Plano:** Genera una sección plana en cualquier eje y separa la malla en dos sólidos independientes herméticos (_watertight_).
- **Corte por Región / Encastre:** Extruye o desplaza las caras seleccionadas para crear superficies de encastre con profundidad ajustable (`Relieve/Junta`) y tolerancia de encastre (`Holgura`).
- **Operación Booleana:** Uso de `@manifold3d/js` en un Web Worker o proceso asíncrono para garantizar que los modelos resultantes no tengan agujeros (_manifold/watertight_) listos para _slicers_ de impresión 3D (Cura, PrusaSlicer, Bambu Studio).

### 4. Gestión de Piezas y Exportación

- Panel de lista de piezas generadas (_Pieza 1, Pieza 2..._).
- Controles para ocultar/mostrar, aislar o cambiar el color de visualización de cada pieza.
- Botón para exportar piezas individuales o todo el conjunto en archivos `.stl`.

---

## 🚀 Fases de Implementación Sugeridas para el Agente

### **Fase 1: Estructura, UI Base y Visor STL**

1. Configurar proyecto Vite + Svelte e integrar `m3-svelte` para el tema de colores y componentes base.
2. Crear un componente `<Viewport3D/>` en Svelte que inicialice Three.js, luces, `OrbitControls` y `GridHelper`.
3. Implementar el cargador `STLLoader` con soporte para arrastrar archivos a la pantalla.
4. Agregar los `TransformControls` (Mover, Rotar, Escalar) y vincular sus eventos a los datos del objeto.

### **Fase 2: Indexación BVH y Herramienta de Selección (Pincel/Región)**

1. Configurar `three-mesh-bvh` al cargar el modelo `.stl` para acelerar el raycasting.
2. Crear un material personalizado o _Vertex Colors_ para pintar dinámicamente las caras seleccionadas por el usuario.
3. Implementar la lógica del Pincel (radio de acción) y de Región (crecimiento por normales adyacentes).
4. Implementar las funciones de utilidad de selección: `Crear` (expandir selección), `Suavizar` y `Rellenar`.

### **Fase 3: Integración de `@manifold3d/js` y Corte por Plano**

1. Cargar el módulo WASM `@manifold3d/js`.
2. Convertir una `BufferGeometry` de Three.js al formato de datos de Manifold (`Manifold.ofMesh`).
3. Implementar la operación de rebanado por plano (`planeCut` / `trimByPlane`).
4. Reconstruir la malla de Three.js a partir de la salida de Manifold y rellenar automáticamente la cara del corte.

### **Fase 4: Cortes Complejos (Relieve / Encastres / Holguras)**

1. Implementar la generación de volumen de corte a partir de la selección pintada por el usuario.
2. Aplicar la operación booleana de diferencia (`difference`) o unión (`union`) para crear la pestaña/muesca de encastre.
3. Agregar la variable de `Holgura` (offset negativo/positivo de 0.1mm a 0.5mm) para garantizar que las piezas impresas encajen en la realidad.

### **Fase 5: UI con Material 3 y Exportación Final**

1. Diseñar el panel de control lateral/inferior usando componentes de `m3-svelte` (Botones, Sliders de sensibilidad/profundidad, Checkboxes de inversión, Toast de progreso).
2. Implementar `STLExporter` para descargar cada pieza generada como un archivo `.stl` independiente.
3. Sistema básico de Deshacer / Rehacer (_Undo/Redo_) guardando el historial de estados de las mallas.

---

## 💡 Instrucciones Adicionales para el Agente

- **Rendimiento:** Las operaciones pesadas de Manifold (CSG) deben mostrar un indicador de carga (`Progress` / `Loading` de `m3-svelte`) para evitar que la UI parezca congelada.
- **Tipado:** Escribir el código utilizando TypeScript siempre que sea posible para garantizar interfaces limpias entre la UI de Svelte y los adapters de Three.js/Manifold.

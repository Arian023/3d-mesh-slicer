// Modos de herramienta y estado global (`modes.ts` + `stores.svelte.ts`).
//
// La regla que se vigila aquí viene de una medición con CDP: el patrón
// «Button label + input checkbox + onclick» dispara el handler DOS veces en un
// clic físico y el toggle se activa y desactiva en el mismo clic. La
// solución fue centralizar el toggle en estas funciones y que los botones y
// los atajos llamen a las MISMAS. Estos tests son el contrato que ambos
// consumen.

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  appState,
  DEFAULTS,
  type SelectionMode,
  type TransformMode,
  type UiTab,
} from "./stores.svelte.js";
import { clearModes, setSelectionMode, setTransformMode } from "./modes.js";
import type { ThreeEngine } from "./three/engine.js";

/** Engine falso: solo registra qué modo se le pide. */
function fakeEngine() {
  return {
    setTransformMode: vi.fn(),
  } as unknown as ThreeEngine & { setTransformMode: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  appState.transformMode = null;
  appState.selectionMode = null;
  appState.uiTab = "transform";
});

describe("setTransformMode", () => {
  it("activa el modo y avisa al motor", () => {
    const engine = fakeEngine();
    setTransformMode(engine, "translate");
    expect(appState.transformMode).toBe("translate");
    expect(engine.setTransformMode).toHaveBeenCalledWith("translate");
  });

  it("cambia a la pestaña Transformar (la UI sigue a la herramienta)", () => {
    // Si no, el usuario pulsa «Mover» y los controles de la pestaña Corte
    // siguen visibles: no sabe dónde tocar.
    appState.uiTab = "cut";
    setTransformMode(null, "rotate");
    expect(appState.uiTab).toBe("transform");
  });

  it("desactiva la herramienta de selección: no se pintan dos cosas a la vez", () => {
    // Pintar mientras se mueve el gizmo haría los dos gestos a la vez.
    appState.selectionMode = "brush";
    setTransformMode(null, "translate");
    expect(appState.selectionMode).toBeNull();
  });

  it("NO hace toggle: activar dos veces el mismo modo lo deja activo", () => {
    // ASIMETRÍA IMPORTANTE con `setSelectionMode`, que sí alterna sola. Aquí
    // el toggle lo hace QUIEN LLAMA (`App.svelte`:
    // `appState.transformMode === "translate" ? null : "translate"`). Es
    // deliberado — el atajo de teclado y el botón Repiten exactamente esa
    // expresión — pero significa que llamar dos veces con el mismo modo no
    // desactiva nada. Si alguna vez se unifica el comportamiento, este test
    // avisa.
    setTransformMode(null, "translate");
    setTransformMode(null, "translate");
    expect(appState.transformMode).toBe("translate");
  });

  it("con null solo desactiva, sin cambiar la pestaña", () => {
    appState.uiTab = "selection";
    setTransformMode(null, null);
    expect(appState.transformMode).toBeNull();
    // La pestaña NO se toca: es la tecla Escape, no un cambio de herramienta.
    expect(appState.uiTab).toBe("selection");
  });

  it("funciona sin motor (engine = null)", () => {
    // El panel se monta antes de que el motor exista: ninguna de estas
    // funciones puedeassume que lo hay.
    expect(() => setTransformMode(null, "scale")).not.toThrow();
    expect(appState.transformMode).toBe("scale");
  });
});

describe("setSelectionMode", () => {
  it("activa el modo y avisa al motor de que no mueva", () => {
    const engine = fakeEngine();
    setSelectionMode(engine, "region");
    expect(appState.selectionMode).toBe("region");
    // Al pintar no hay gizmo: se anula el modo de transformación.
    expect(engine.setTransformMode).toHaveBeenCalledWith(null);
  });

  it("es un toggle: el mismo modo dos veces lo desactiva", () => {
    // El clic del botón y el atajo de teclado llaman aquí. Si esta función no
    // fuera idempotente por modo, un clic activaría y desactivaría a la vez.
    setSelectionMode(null, "brush");
    expect(appState.selectionMode).toBe("brush");
    setSelectionMode(null, "brush");
    expect(appState.selectionMode).toBeNull();
  });

  it("cambiar de una herramienta de selección a otra la sustituye", () => {
    setSelectionMode(null, "brush");
    setSelectionMode(null, "lasso");
    expect(appState.selectionMode).toBe("lasso");
  });

  it("desactiva la herramienta de transformación", () => {
    appState.transformMode = "scale";
    setSelectionMode(null, "region");
    expect(appState.transformMode).toBeNull();
  });

  it("cambia a la pestaña Seleccionar", () => {
    appState.uiTab = "transform";
    setSelectionMode(null, "lasso");
    expect(appState.uiTab).toBe("selection");
  });

  it("desactivar (vuelta a null) NO cambia de pestaña", () => {
    appState.uiTab = "transform";
    setSelectionMode(null, "brush");
    setSelectionMode(null, "brush");
    expect(appState.selectionMode).toBeNull();
    expect(appState.uiTab).toBe("selection");
  });
});

describe("clearModes (Escape)", () => {
  it("desactiva las dos familias de herramientas a la vez", () => {
    appState.transformMode = "translate";
    appState.selectionMode = "region";
    const engine = fakeEngine();
    clearModes(engine);
    expect(appState.transformMode).toBeNull();
    expect(appState.selectionMode).toBeNull();
    expect(engine.setTransformMode).toHaveBeenCalledWith(null);
  });

  it("no toca la pestaña activa", () => {
    // Escape no debe cerrar la pestaña: el usuario puede querer seguir en la
    // misma sección mirando los deslizadores.
    appState.uiTab = "cut";
    clearModes(null);
    expect(appState.uiTab).toBe("cut");
  });
});

describe("invariantes de la combinación de modos", () => {
  it("nunca hay transformación y selección a la vez", () => {
    const transformModes: TransformMode[] = ["translate", "rotate", "scale"];
    const selectionModes: SelectionMode[] = ["brush", "region", "lasso"];
    for (const t of transformModes) {
      for (const s of selectionModes) {
        setTransformMode(null, t);
        setSelectionMode(null, s);
        expect(appState.transformMode).toBeNull();
        expect(appState.selectionMode).toBe(s);
        setSelectionMode(null, s);
        setTransformMode(null, t);
        expect(appState.selectionMode).toBeNull();
        expect(appState.transformMode).toBe(t);
      }
    }
  });

  it("la pestaña corresponde a la última herramienta usada", () => {
    const pares: Array<[UiTab, () => void]> = [
      ["transform", () => setTransformMode(null, "translate")],
      ["selection", () => setSelectionMode(null, "brush")],
    ];
    for (const [tab, accion] of pares) {
      accion();
      expect(appState.uiTab).toBe(tab);
    }
  });
});

describe("DEFAULTS: los valores de los sliders", () => {
  it("cada slider tiene su valor por defecto", () => {
    // El botón ↺ los restaura. Si un valor no está aquí, el reset no lo
    // restaura y el usuario se queda con un slider que no vuelve al origen.
    expect(DEFAULTS).toEqual({
      brushSize: 12,
      regionAngle: 30,
      planeOffset: 0,
      clearance: 0.2,
      reliefDepth: 2,
      cutDepth: 2,
      smoothIterations: 1,
    });
  });

  it("el estado inicial coincide con los defaults (reset no cambia nada al abrir)", () => {
    // Si el estado inicial fuera distinto del default, el ↺ saltaría de golpe
    // la primera vez que se pulse.
    expect(appState.brushSize).toBe(DEFAULTS.brushSize);
    expect(appState.regionAngle).toBe(DEFAULTS.regionAngle);
    expect(appState.planeOffset).toBe(DEFAULTS.planeOffset);
    expect(appState.clearance).toBe(DEFAULTS.clearance);
    expect(appState.reliefDepth).toBe(DEFAULTS.reliefDepth);
    expect(appState.cutDepth).toBe(DEFAULTS.cutDepth);
    expect(appState.smoothIterations).toBe(DEFAULTS.smoothIterations);
  });

  it("los valores por defecto tienen sentido para impresión 3D", () => {
    // No es arbitrario: 0.2 mm es la holgura típica de una FDM, 2 mm el
    // relieve de un encastre y 1 la primera pasada de Suavizar.
    expect(DEFAULTS.clearance).toBeGreaterThan(0);
    expect(DEFAULTS.clearance).toBeLessThan(0.5);
    expect(DEFAULTS.reliefDepth).toBeGreaterThan(0);
    expect(DEFAULTS.smoothIterations).toBe(1);
    expect(DEFAULTS.regionAngle).toBeGreaterThanOrEqual(15);
    expect(DEFAULTS.regionAngle).toBeLessThanOrEqual(60);
  });
});

describe("touch(): invalida las vistas derivadas", () => {
  it("incrementa la versión para forzar el redibuzo", () => {
    const antes = appState.version;
    appState.touch();
    expect(appState.version).toBe(antes + 1);
  });
});

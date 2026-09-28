// Tour de bienvenida / tutorialización (driver.js, sin dependencias).
// driver.js 1.8: `progressText` usa `{{current}}`/`{{total}}`; no existe
// `closeBtnText` (el cierre nativo es solo "×"), así que el botón "Omitir"
// exigido se inyecta a mano en `onPopoverRender`.

import {
  driver,
  type Driver,
  type DriveStep,
  type PopoverDOM,
} from "driver.js";
import "driver.js/dist/driver.css";
import { appState, type UiTab } from "./stores.svelte.js";

const TOUR_KEY = "mesh-slicer:tour-seen-v1";

let activeDriver: Driver | null = null;

/**
 * El panel es de una sola pestaña activa, así que el ancla de un paso solo
 * existe si su pestaña está abierta. driver.js 1.8 no tiene `onBeforeShow`
 * (verificado en `driver.js.d.mts`): el gancho correcto es `onNextClick`, que
 * adelanta la pestaña ANTES de avanzar, más `waitForElement` para que espere
 * con un MutationObserver a que Svelte monte el ancla nueva. Sin esto, el tour
 * se saltaría los pasos de las pestañas inactivas.
 *
 * Se inyecta como parte de `popover`, así que hay que combinarlo con el texto.
 */
function openTabOnNext(popover: DriveStep["popover"], tab: UiTab) {
  return {
    ...popover,
    onNextClick: () => {
      appState.uiTab = tab;
      activeDriver?.moveNext();
    },
  };
}

const STEPS: DriveStep[] = [
  {
    element: '[data-tour="upload"]',
    popover: {
      title: "1 · Sube tu modelo",
      description:
        "Arrastra un .stl, .3mf o .obj al visor o pulsa «Subir modelo». También puedes encuadrar la pieza (F) y centrar su pívot (C).",
      side: "bottom",
      align: "start",
    },
  },
  {
    element: '[data-tour="viewport"]',
    popover: {
      title: "2 · Visor 3D",
      description:
        "Orbita con el botón izquierdo, zoom con la rueda y panorámica con el botón derecho. Aquí pintas la selección y ves el resultado de cada corte.",
      side: "bottom",
      align: "center",
    },
  },
  {
    element: '[data-tour="transform"]',
    waitForElement: 600,
    popover: openTabOnNext(
      {
        title: "3 · Transformar",
        description:
          "Mover (V), Rotar (R) y Escalar (S). Pulsa de nuevo el botón o Escape para salir del modo.",
        side: "left",
        align: "start",
      },
      "selection",
    ),
  },
  {
    element: '[data-tour="selection"]',
    waitForElement: 600,
    popover: openTabOnNext(
      {
        title: "4 · Seleccionar caras",
        description:
          "Pincel (B), Región (W) y Lazo (L). En Región, el cursor previsualiza lo que se va a pintar antes de hacer clic. Alt + clic borra; Alt + rueda ajusta el tamaño o la sensibilidad. «Crear», «Suavizar» y «Rellenar» refinan la selección.",
        side: "left",
        align: "start",
      },
      "cut",
    ),
  },
  {
    element: '[data-tour="cut"]',
    // Último paso de pestañas: no hay a cuál avanzar, así que solo espera
    // a que la pestaña esté montada.
    waitForElement: 600,
    popover: {
      title: "5 · Cortar y encastres",
      description:
        "Corta por plano (eje + offset) o crea un encastre macho-hembra a partir de la selección, con holgura y relieve ajustables.",
      side: "left",
      align: "start",
    },
  },
  {
    element: '[data-tour="pieces"]',
    popover: {
      title: "6 · Piezas",
      description:
        "Activa, recolorea, aísla o elimina cada pieza. Clic en una fila para trabajar sobre ella.",
      side: "left",
      align: "start",
    },
  },
  {
    element: '[data-tour="export"]',
    popover: {
      title: "7 · Exportar",
      description:
        "Descarga la pieza activa o todas en .stl, listas para tu slicer, o un único 3MF con los colores de cada pieza. Puedes reabrir este tour cuando quieras con el botón de ayuda (?) de esta barra.",
      side: "bottom",
      align: "end",
    },
  },
];

/** Inyecta el botón textual «Omitir» (salta el tour = lo cierra y lo marca visto). */
function injectSkipButton(d: Driver, popover: PopoverDOM) {
  const bar = popover.footer;
  if (!bar || bar.querySelector(".mesh-tour-skip")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mesh-tour-skip";
  btn.textContent = "Omitir";
  btn.setAttribute("aria-label", "Omitir el tour");
  btn.addEventListener("click", () => d.destroy());
  bar.prepend(btn);
}

export function hasSeenTour(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === "1";
  } catch {
    return true; // Sin almacenamiento: no molestar con el tour.
  }
}

export function markSeenTour(): void {
  try {
    localStorage.setItem(TOUR_KEY, "1");
  } catch {
    /* sin almacenamiento: nada que persistir */
  }
}

/** Arranca el tour desde el primer paso (cierra el anterior si seguía activo). */
export function startTour(): void {
  if (typeof document === "undefined") return;
  activeDriver?.destroy();
  const d = driver({
    steps: STEPS,
    animate: true,
    allowClose: true,
    overlayClickBehavior: "close",
    allowKeyboardControl: true,
    smoothScroll: true,
    stagePadding: 8,
    stageRadius: 8,
    overlayOpacity: 0.6,
    popoverOffset: 12,
    showProgress: true,
    progressText: "{{current}} de {{total}}",
    nextBtnText: "Siguiente",
    prevBtnText: "Anterior",
    doneBtnText: "Terminar",
    popoverClass: "mesh-tour",
    onPopoverRender: (popover) => injectSkipButton(d, popover),
    onDestroyed: () => {
      markSeenTour();
      if (activeDriver === d) activeDriver = null;
    },
  });
  activeDriver = d;
  d.drive(0);
}

/** El tour está activo (para evitar atajos conflictivos mientras se muestra). */
export function isTourActive(): boolean {
  return activeDriver?.isActive() ?? false;
}

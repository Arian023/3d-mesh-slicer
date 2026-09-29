// Tour guiado (driver.js) y sus reglas:
//
//  · Los 7 pasos anclan a `[data-tour="…"]`, y el ancla tiene que existir en
//    el DOM: si un componente renombra el atributo, el paso se queda sin
//    destino y driver.js lo muestra encima de la esquina de la pantalla.
//  · Solo se autoarranca una vez, con un flag en `localStorage`.
//  · El botón «Omitir» no existe en la API de driver.js: se inyecta a mano
//    en `onPopoverRender`, porque `closeBtnText` NO EXISTE en 1.8.
//
// Se usa `happy-dom`… salvo que el entorno por defecto es Node: aquí hace
// falta `localStorage` y `document`, que son los dos motivos por los que este
// fichero lleva su propio `@vitest-environment`.

// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hasSeenTour, isTourActive, markSeenTour } from "./tour.js";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOUR_KEY = "mesh-slicer:tour-seen-v1";

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("hasSeenTour / markSeenTour", () => {
  it("empieza sin marcar (el tour se autoarranca en la primera visita)", () => {
    expect(hasSeenTour()).toBe(false);
  });

  it("markSeenTour() lo deja marcado para siempre", () => {
    markSeenTour();
    expect(hasSeenTour()).toBe(true);
    expect(localStorage.getItem(TOUR_KEY)).toBe("1");
  });

  it("el flag es idempotente", () => {
    markSeenTour();
    markSeenTour();
    expect(localStorage.getItem(TOUR_KEY)).toBe("1");
  });

  it("si el almacenamiento falla, se considera visto (no molestar)", () => {
    // Modo privado o almacenamiento lleno: preferimos no saltar un tour en
    // cada recarga a molestar al usuario. El `catch` de `hasSeenTour` devuelve
    // `true` justamente para eso, y este test lo fija.
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("almacenamiento no disponible");
      },
    });
    try {
      expect(hasSeenTour()).toBe(true);
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
    }
  });

  it("markSeenTour() no lanza si el almacenamiento falla", () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("almacenamiento no disponible");
      },
    });
    try {
      expect(() => markSeenTour()).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
    }
  });
});

describe("isTourActive", () => {
  it("false si no hay tour corriendo", () => {
    expect(isTourActive()).toBe(false);
  });
});

describe("las anclas del tour existen en el código", () => {
  // El fallo más caro del tour: renombrar un `data-tour` en un componente y
  // que el paso se quede flotando sin highlighting, sin error de consola.
  // Se comprueba leyendo los `.svelte` del repo: si el atributo desaparece de
  // ahí, este test falla antes de que lo vea el usuario.
  const ANCLAS = [
    "upload",
    "viewport",
    "transform",
    "selection",
    "cut",
    "pieces",
    "export",
  ];

  it("cada paso tiene su ancla en algún componente", () => {
    const fuentes = readdirSync(join(REPO, "components"))
      .filter((f) => f.endsWith(".svelte"))
      .map((f) => ({
        file: f,
        texto: readFileSync(join(REPO, "components", f), "utf8"),
      }));
    const app = {
      file: "App.svelte",
      texto: readFileSync(join(REPO, "App.svelte"), "utf8"),
    };

    for (const ancla of ANCLAS) {
      const donde = [...fuentes, app].filter((f) =>
        f.texto.includes(`data-tour="${ancla}"`),
      );
      expect(
        donde.map((d) => d.file),
        `falta el ancla data-tour="${ancla}"`,
      ).not.toHaveLength(0);
    }
  });

  it("ningún ancla del tour sobra (sin componentes huérfanos)", () => {
    // Al revés: un `data-tour` que el tour ya no usa es código muerto que
    // hace creer que hay un paso que no existe.
    const tour = readFileSync(join(REPO, "lib", "tour.ts"), "utf8");
    const fuentes = [
      ...readdirSync(join(REPO, "components"))
        .filter((f) => f.endsWith(".svelte"))
        .map((f) => readFileSync(join(REPO, "components", f), "utf8")),
      readFileSync(join(REPO, "App.svelte"), "utf8"),
    ].join("\n");
    const usadas = [...fuentes.matchAll(/data-tour="([a-z]+)"/g)].map(
      (m) => m[1],
    );
    for (const usada of usadas) {
      expect(ANCLAS, `ancla "${usada}" en el tour pero no en ANCLAS`).toContain(
        usada,
      );
    }
    for (const f of fuentes.matchAll(/data-tour="([a-z]+)"/g)) {
      expect(ANCLAS, `data-tour="${f[1]}" sin paso en el tour`).toContain(f[1]);
    }
    expect(tour).toContain("STEPS");
  });
});

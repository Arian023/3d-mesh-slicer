// Geometría CSG pura (`manifold-core.ts`): conversión three<->Manifold, tapón
// de extracción y corte completo por plano ajustado a la región.
//
// Estas son las pruebas que importan: una operación booleana mal planteada no
// da error, da un sólido plausible pero equivocado (la primera versión de
// «Aplicar corte» extruía la silueta y partía un cacho de 1.3 mm³ en vez de
// dos mitades). Aquí todo se comprueba con números, no con ausencia de error.

import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import ManifoldInit from "manifold-3d";
import { existsSync, readFileSync } from "node:fs";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import {
  bakedWorldGeometry,
  buildPinSoup,
  expandSoupForClearance,
  extractBySelection,
  fitPlaneToFaces,
  geometryToManifold,
  manifoldToGeometry,
  soupToManifold,
  splitThroughSelection,
  type Manifold,
  type ManifoldModule,
} from "./manifold-core.js";
import { weldGeometry } from "./weld.js";
import { closeSelectedSurface } from "./selection-solid.js";

let mod: ManifoldModule;

beforeAll(async () => {
  mod = await ManifoldInit();
  mod.setup();
});

/** Caja centrada de `size` mm, soldada e indexada (como tras la carga real). */
function box(size: number) {
  const g = new THREE.BoxGeometry(size, size, size);
  const w = weldGeometry(g, { computeNormals: false });
  g.dispose();
  return w;
}

/**
 * Convierte una geometría a Manifold. Perezoso a propósito: el cuerpo de un
 * `describe` se evalúa al COLECTAR los tests, antes de que corra `beforeAll`,
 * así que leer `mod` aquí dentro daría `undefined`.
 */
function toManifold(geo: THREE.BufferGeometry) {
  return geometryToManifold(mod, geo);
}

/**
 * Igual que `toManifold` pero devolviendo el tipo de instancia. Se usa como
 * `const base = () => toManifold(…)` en los `describe` donde el módulo solo
 * está disponible dentro de los tests (el cuerpo de un `describe` se evalúa al
 * colectar, antes de `beforeAll`).
 */

/** Selecciona las caras cuya normal media apunte a `dir` (dot > 0.9). */
function facesTowards(
  geo: THREE.BufferGeometry,
  dir: THREE.Vector3,
): Set<number> {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const index = geo.index!;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();
  const out = new Set<number>();
  for (let f = 0; f < index.count / 3; f++) {
    a.fromBufferAttribute(pos, index.getX(f * 3));
    b.fromBufferAttribute(pos, index.getX(f * 3 + 1));
    c.fromBufferAttribute(pos, index.getX(f * 3 + 2));
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac).normalize();
    if (n.dot(dir) > 0.9) out.add(f);
  }
  return out;
}

const IDENTITY = new THREE.Matrix4();

describe("geometryToManifold / manifoldToGeometry", () => {
  it("ida y vuelta: el volumen se conserva", () => {
    const geo = box(20);
    const m = toManifold(geo);
    expect(m.status()).toBe("NoError");
    // Caja de 20 mm: 20³ = 8000 mm³.
    expect(m.volume()).toBeCloseTo(8000, 0);

    const back = manifoldToGeometry(m);
    expect(back.index).not.toBeNull();
    expect(back.index!.count / 3).toBe(m.numTri());
    const again = toManifold(back);
    expect(again.volume()).toBeCloseTo(8000, 0);
  });

  it("acepta geometría no indexada (la genera manifoldToGeometry siempre indexada, pero el worker puede no mandar índice)", () => {
    const soup = box(20).toNonIndexed();
    const m = toManifold(soup);
    expect(m.volume()).toBeCloseTo(8000, 0);
  });

  it("lanza un mensaje legible si la malla no es estanca", () => {
    // Caja con la cara +X eliminada: hay un borde abierto.
    const geo = box(20);
    const kept = Array.from(geo.index!.array).slice(0, geo.index!.count - 6);
    const holed = new THREE.BufferGeometry();
    holed.setAttribute("position", geo.getAttribute("position"));
    holed.setIndex(kept);
    // El mensaje va al usuario final: tiene que explicar qué hacer, no sacar
    // un `ManifoldError: NotManifold` de la biblioteca.
    expect(() => toManifold(holed)).toThrow(
      /no es estanca|prueba con otro modelo/i,
    );
  });
});

describe("bakedWorldGeometry", () => {
  it("aplica la transformación ANTES de soldar", () => {
    // Dos vértices que colapsan al mover la malla deben fundirse después del
    // movimiento. Si se soldaran antes, la arista se abriría.
    // 6 vértices, todos distintos: dos triángulos que comparten una arista
    // casi (separados 0.001 en X, por encima de la tolerancia de 1e-4).
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array([
          // triángulo 1
          0, 0, 0, 10, 0, 0, 0, 10, 0,
          // triángulo 2: los dos primeros vértices están desplazados 0.001
          0.001, 0, 0, 10.001, 0, 0, 10, 10, 0,
        ]),
        3,
      ),
    );
    // Soldados tal cual: siguen siendo 6, la arista está abierta.
    expect(
      weldGeometry(geo, { computeNormals: false }).attributes.position.count,
    ).toBe(6);

    // Con escala 0.01 en X, la separación de 0.001 pasa a 0.00001: los dos
    // vértices que compartían la arista se funden. (OJO: `mergeVertices` no
    // compara distancias, cuantiza a una rejilla de la tolerancia, así que el
    // hueco tiene que caer en la MISMA celda: 0.001 con escala 0.1 NO fusiona.)
    const baked = bakedWorldGeometry(
      geo,
      new THREE.Matrix4().makeScale(0.01, 1, 1),
    );
    // 6 -> 4: se funden los dos pares (0 con 0.001, y 10 con 10.001).
    expect(baked.attributes.position.count).toBe(4);
    // Si se soldara ANTES de mover, quedarían sueltos y la arista seguiría
    // abierta: el orden (transformar y luego soldar) es lo que importa.
  });

  it("recibe geometría y matriz, no un Mesh (el worker no tiene escena)", () => {
    // Si se le pasara `{ geometry } as Mesh` sin matrixWorld, reventaría con
    // «Cannot read properties of undefined (reading 'elements')». La firma
    // (geometry, matrix) es lo que evita ese bug.
    const geo = box(10);
    const baked = bakedWorldGeometry(geo, IDENTITY);
    expect(toManifold(baked).volume()).toBeCloseTo(1000, 0);
  });
});

describe("buildPinSoup: extrusión de la región", () => {
  const geo = box(20);
  const top = facesTowards(geo, new THREE.Vector3(0, 0, 1));

  it("da centroide, normal y área de la región", () => {
    const soup = buildPinSoup(geo, top, IDENTITY, 0, 0);
    // La tapa de una caja de 20 está en z = +10, mide 20x20 = 400 mm².
    expect(soup.area).toBeCloseTo(400, 3);
    expect(soup.normal.z).toBeCloseTo(1, 5);
    expect(soup.centroid.x).toBeCloseTo(0, 5);
    expect(soup.centroid.y).toBeCloseTo(0, 5);
    expect(soup.centroid.z).toBeCloseTo(10, 5);
  });

  it("lanza si la región cubre una superficie cerrada (no hay dirección)", () => {
    // Una esfera entera anula la normal media: no hay forma de saber hacia
    // dónde extruir. El mensaje tiene que decirlo, porque el usuario solo ve
    // que ha pintado «todo».
    const sphere = weldGeometry(new THREE.SphereGeometry(10, 24, 16), {
      computeNormals: false,
    });
    const all = new Set(
      Array.from({ length: sphere.index!.count / 3 }, (_, i) => i),
    );
    expect(() => buildPinSoup(sphere, all, IDENTITY, 0, 0)).toThrow(
      /no define una dirección|cubre toda la superficie/i,
    );
  });

  it("el sólido extruido mide área × profundidad", () => {
    const soup = buildPinSoup(geo, top, IDENTITY, 0, 3);
    const m = soupToManifold(mod, soup.positions);
    // 400 mm² × 3 mm = 1200 mm³.
    expect(m.volume()).toBeCloseTo(1200, 0);
  });
});

describe("expandSoupForClearance: la holgura solo engorda en el plano", () => {
  it("sin holgura devuelve el mismo buffer (sin coste)", () => {
    const soup = buildPinSoup(
      box(20),
      facesTowards(box(20), new THREE.Vector3(0, 0, 1)),
      IDENTITY,
      0,
      2,
    );
    expect(expandSoupForClearance(soup, 0)).toBe(soup.positions);
  });

  it("con holgura ensancha la huella sin cambiar la profundidad", () => {
    const geo = box(20);
    const top = facesTowards(geo, new THREE.Vector3(0, 0, 1));
    const soup = buildPinSoup(geo, top, IDENTITY, 0, 2);
    const grown = expandSoupForClearance(soup, 0.5);
    const m = soupToManifold(mod, grown);
    // La expansión es RADIAL (cada vértice se aleja 0.5 del centroide), no un
    // escalado en X e Y: por eso no sale 22×22×2 = 968 sino 857.57. La forma
    // queda entre el cuadrado sin holgura (800) y el máximo ideal (968).
    expect(m.volume()).toBeGreaterThan(800);
    expect(m.volume()).toBeLessThan(968);
    // Y el hueco engorda, que es lo que importa: el tapón tiene que volver a
    // entrar con juego.
    expect(m.volume()).toBeGreaterThan(
      soupToManifold(mod, soup.positions).volume(),
    );
  });
});

describe("extractBySelection: «Extraer pieza» saca un tapón", () => {
  const SIZE = 20;
  const geo = box(SIZE);
  const top = facesTowards(geo, new THREE.Vector3(0, 0, 1));
  /** Base lista, construida dentro de cada test (módulo ya cargado). */
  const base = (): Manifold => toManifold(bakedWorldGeometry(geo, IDENTITY));

  it("el tapón mide exactamente área × profundidad", () => {
    for (const depth of [1, 2.5, 5]) {
      const r = extractBySelection(mod, base(), geo, top, IDENTITY, depth, 0);
      // Tapa 20×20 = 400 mm². Medido en la app: 400 / 1000 / 2000 mm³.
      expect(r.extracted.volume()).toBeCloseTo(400 * depth, 0);
      expect(r.extracted.volume()).toBeCloseTo(r.expectedVolume, 0);
    }
  });

  it("conserva el volumen: tapón + resto == original (deriva 0)", () => {
    for (const depth of [1, 2.5, 5]) {
      const r = extractBySelection(mod, base(), geo, top, IDENTITY, depth, 0);
      const sum = r.extracted.volume() + r.remainder.volume();
      expect(sum).toBeCloseTo(base().volume(), 6);
    }
  });

  it("ambos sólidos son válidos", () => {
    const r = extractBySelection(mod, base(), geo, top, IDENTITY, 2, 0);
    expect(r.extracted.status()).toBe("NoError");
    expect(r.remainder.status()).toBe("NoError");
    expect(r.extracted.isEmpty()).toBe(false);
    expect(r.remainder.isEmpty()).toBe(false);
  });

  it("el tapón NO crece con la holgura (el bug de la Fase 10)", () => {
    // Este es el fallo que la prueba destapó: una única construcción servía
    // para el tapón y para el cortador, así que el tapón medía
    // `depth + clearance + overshoot` y CRECÍA con la holgura, que es justo lo
    // contrario de lo que tiene que hacer: tiene que volver a entrar en su
    // hueco. Con dos construcciones distintas, el tapón mide lo mismo siempre.
    const sinHolgura = extractBySelection(
      mod,
      base(),
      geo,
      top,
      IDENTITY,
      2,
      0,
    );
    for (const clearance of [0.05, 0.2, 0.5]) {
      const r = extractBySelection(
        mod,
        base(),
        geo,
        top,
        IDENTITY,
        2,
        clearance,
      );
      expect(r.extracted.volume()).toBeCloseTo(
        sinHolgura.extracted.volume(),
        6,
      );
    }
  });

  it("la holgura engorda el hueco: el resto pierde material", () => {
    const sinHolgura = extractBySelection(
      mod,
      base(),
      geo,
      top,
      IDENTITY,
      2,
      0,
    );
    for (const clearance of [0.05, 0.2, 0.5]) {
      const r = extractBySelection(
        mod,
        base(),
        geo,
        top,
        IDENTITY,
        2,
        clearance,
      );
      expect(r.remainder.volume()).toBeLessThan(sinHolgura.remainder.volume());
    }
  });

  it("más profundidad, más volumen: el slider manda", () => {
    const v1 = extractBySelection(
      mod,
      base(),
      geo,
      top,
      IDENTITY,
      1,
      0,
    ).extracted.volume();
    const v4 = extractBySelection(
      mod,
      base(),
      geo,
      top,
      IDENTITY,
      4,
      0,
    ).extracted.volume();
    expect(v4 / v1).toBeCloseTo(4, 1);
  });

  it("rechaza la profundidad 0 y la selección vacía con mensaje", () => {
    expect(() =>
      extractBySelection(mod, base(), geo, top, IDENTITY, 0, 0),
    ).toThrow(/profundidad debe ser mayor/i);
    expect(() =>
      extractBySelection(mod, base(), geo, new Set(), IDENTITY, 2, 0),
    ).toThrow();
  });

  it("el tapón nunca fabrica material fuera de la pieza", () => {
    const original = base();
    const r = extractBySelection(mod, original, geo, top, IDENTITY, 15, 0);
    // Con demasiada profundidad la extracción debe fallar, no producir un cubo de 30 mm.
    expect(r.extracted.subtract(original).volume()).toBeCloseTo(0, 6);
    expect(() =>
      extractBySelection(mod, original, geo, top, IDENTITY, 30, 0),
    ).toThrow(/vació/i);
  });
});

describe("extracción por cierre local de la superficie seleccionada", () => {
  const cupPath = process.env.MESH_CUP_STL ?? "samples/coffe-cup.stl";
  it.skipIf(!existsSync(cupPath))(
    "taza real: extrae la manija exterior sin dejar una lámina interna",
    () => {
      const bytes = readFileSync(cupPath);
      const raw = new STLLoader().parse(
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      );
      const geo = weldGeometry(raw);
      const base = toManifold(geo);
      const pos = geo.attributes.position;
      const index = geo.index!;
      const faces = new Set<number>();
      for (let f = 0; f < index.count / 3; f++) {
        if ([0, 1, 2].every((k) => pos.getY(index.getX(f * 3 + k)) > 47.5))
          faces.add(f);
      }
      const r = extractBySelection(mod, base, geo, faces, IDENTITY, 3, 0, true);
      const closed = closeSelectedSurface(geo, faces, IDENTITY);
      expect(closed.capFaces.length).toBeGreaterThanOrEqual(2);
      // El cierre no plano puede sobresalir mínimamente: el booleano lo limita
      // a la base. La diferencia debe ser menor que 0,001 % del volumen.
      expect(
        Math.abs(r.extracted.volume() - closed.volume) / closed.volume,
      ).toBeLessThan(1e-5);
      const untouchedBody = base.trimByPlane([0, -1, 0], -47);
      expect(r.extracted.intersect(untouchedBody).volume()).toBeCloseTo(0, 4);
      expect(r.remainder.trimByPlane([0, -1, 0], -47).volume()).toBeCloseTo(
        untouchedBody.volume(),
        2,
      );
      const loose = extractBySelection(
        mod,
        base,
        geo,
        faces,
        IDENTITY,
        2.5,
        0.2,
        true,
      );
      expect(loose.extracted.volume()).toBeCloseTo(r.extracted.volume(), 4);
      expect(loose.remainder.trimByPlane([0, -1, 0], -47).volume()).toBeCloseTo(
        untouchedBody.volume(),
        2,
      );
      closed.geometry.dispose();
      closed.caps.dispose();
      expect(r.extracted.status()).toBe("NoError");
      expect(r.remainder.status()).toBe("NoError");
      expect(r.extracted.volume()).toBeGreaterThan(100);
      expect(r.extracted.volume() + r.remainder.volume()).toBeCloseTo(
        base.volume(),
        2,
      );
      expect(r.extracted.intersect(r.remainder).volume()).toBeCloseTo(0, 4);
      expect(r.extracted.subtract(base).volume()).toBeCloseTo(0, 4);
      const remainderGeo = manifoldToGeometry(r.remainder);
      remainderGeo.computeBoundingBox();
      expect(remainderGeo.boundingBox!.max.y).toBeLessThan(55);
    },
  );

  function ringAndBody() {
    const ringGeo = weldGeometry(new THREE.TorusGeometry(10, 2, 12, 48));
    const ring = toManifold(ringGeo);
    const body = mod.Manifold.cube([10, 10, 10], true).translate([30, 0, 0]);
    const base = ring.add(body);
    const geo = manifoldToGeometry(base);
    const pos = geo.attributes.position;
    const index = geo.index!;
    const faces = new Set<number>();
    for (let f = 0; f < index.count / 3; f++) {
      if ([0, 1, 2].every((k) => pos.getX(index.getX(f * 3 + k)) < 15))
        faces.add(f);
    }
    return { base, geo, faces, ring, body };
  }

  it("extrae todo el anillo sin contorno interno residual ni material inventado", () => {
    const { base, geo, faces, ring, body } = ringAndBody();
    const r = extractBySelection(mod, base, geo, faces, IDENTITY, 1, 0, true);
    expect(r.extracted.status()).toBe("NoError");
    expect(r.remainder.status()).toBe("NoError");
    expect(r.extracted.volume()).toBeCloseTo(ring.volume(), 3);
    expect(r.remainder.volume()).toBeCloseTo(body.volume(), 3);
    expect(r.extracted.add(r.remainder).volume()).toBeCloseTo(base.volume(), 3);
    expect(r.extracted.intersect(r.remainder).volume()).toBeCloseTo(0, 5);
    expect(r.extracted.subtract(base).volume()).toBeCloseTo(0, 5);
    expect(
      r.extracted.intersect(mod.Manifold.cube([10, 10, 10], true)).isEmpty(),
    ).toBe(true);
  });

  it("respeta transformación de mundo y holgura sin agrandar lo extraído", () => {
    const { geo, faces } = ringAndBody();
    const matrix = new THREE.Matrix4()
      .makeRotationY(Math.PI / 2)
      .setPosition(8, 4, 2);
    const original = toManifold(bakedWorldGeometry(geo, matrix));
    const exact = extractBySelection(
      mod,
      original,
      geo,
      faces,
      matrix,
      1,
      0,
      true,
    );
    const loose = extractBySelection(
      mod,
      original,
      geo,
      faces,
      matrix,
      1,
      0.2,
      true,
    );
    expect(exact.extracted.volume()).toBeCloseTo(loose.extracted.volume(), 5);
    expect(exact.extracted.subtract(original).volume()).toBeCloseTo(0, 5);
  });

  it("rechaza selección vacía y selección que vacía toda la pieza", () => {
    const geo = box(20);
    const original = toManifold(geo);
    const top = facesTowards(geo, new THREE.Vector3(0, 0, 1));
    expect(() =>
      extractBySelection(mod, original, geo, new Set(), IDENTITY, 1, 0, true),
    ).toThrow(/pinta/i);
    expect(() =>
      extractBySelection(mod, original, geo, top, IDENTITY, 1, 0, true),
    ).toThrow(/selección/i);
    expect(() =>
      extractBySelection(
        mod,
        original,
        geo,
        new Set(Array.from({ length: geo.index!.count / 3 }, (_, i) => i)),
        IDENTITY,
        1,
        0,
        true,
      ),
    ).toThrow(/solo una parte/i);
  });

  function attachedHandle() {
    const body = mod.Manifold.cube([20, 4, 20], true).translate([0, -2, 0]);
    const behind = mod.Manifold.cube([20, 2, 20], true).translate([0, -10, 0]);
    const bottom = mod.Manifold.cube([4, 10, 4], true).translate([0, 5, -6]);
    const top = mod.Manifold.cube([4, 10, 4], true).translate([0, 5, 6]);
    const outer = mod.Manifold.cube([4, 4, 16], true).translate([0, 10, 0]);
    const handle = mod.Manifold.union([bottom, top, outer]);
    const base = mod.Manifold.union([body, behind, handle]);
    const geo = manifoldToGeometry(base);
    const pos = geo.attributes.position;
    const index = geo.index!;
    const faces = new Set<number>();
    for (let f = 0; f < index.count / 3; f++) {
      const ys = [0, 1, 2].map((k) => pos.getY(index.getX(f * 3 + k)));
      if (ys.every((y) => y >= 0) && ys.some((y) => y > 0)) faces.add(f);
    }
    return { base, geo, faces, handle, body, behind };
  }

  it("cierra las dos uniones de una manija conectada sin tocar la pared de atrás", () => {
    const { base, geo, faces, handle, body, behind } = attachedHandle();
    const closed = closeSelectedSurface(geo, faces, IDENTITY);
    expect(closed.capFaces.length).toBe(2);
    const r = extractBySelection(mod, base, geo, faces, IDENTITY, 2.5, 0, true);
    expect(handle.volume()).toBeCloseTo(512, 6);
    expect(r.extracted.volume()).toBeCloseTo(512, 6);
    expect(r.remainder.volume()).toBeCloseTo(2400, 6);
    expect(r.extracted.intersect(body).volume()).toBeCloseTo(0, 6);
    expect(r.extracted.intersect(behind).volume()).toBeCloseTo(0, 6);
    expect(r.remainder.intersect(behind).volume()).toBeCloseTo(
      behind.volume(),
      6,
    );
    expect(r.extracted.intersect(r.remainder).volume()).toBeCloseTo(0, 6);
    expect(r.extracted.volume() + r.remainder.volume()).toBeCloseTo(
      base.volume(),
      6,
    );
  });

  it("la profundidad no cambia la región completa; la holgura solo afecta sus uniones", () => {
    const { base, geo, faces, behind } = attachedHandle();
    const exact = extractBySelection(
      mod,
      base,
      geo,
      faces,
      IDENTITY,
      0.5,
      0,
      true,
    );
    const loose = extractBySelection(
      mod,
      base,
      geo,
      faces,
      IDENTITY,
      20,
      0.2,
      true,
    );
    expect(loose.extracted.volume()).toBeCloseTo(exact.extracted.volume(), 6);
    expect(loose.remainder.volume()).toBeLessThan(exact.remainder.volume());
    expect(loose.remainder.intersect(behind).volume()).toBeCloseTo(
      behind.volume(),
      6,
    );
    expect(loose.extracted.status()).toBe("NoError");
    expect(loose.remainder.status()).toBe("NoError");
  });
});

/**
 * Casquete polar: las caras cuya normal está a menos de `maxAngle` de +Y. Es lo
 * que pinta la herramienta Región haciendo clic en lo alto de una esfera, y es
 * el caso donde la región tiene un centroide INTERIOR (y < r), que es
 * justamente lo que hace que el plano atraviese la pieza en vez de ser
 * tangente.
 *
 * En un cilindro o una esfera el anillo completo NO serviría: sus normales se
 * cancelan y `buildPinSoup` lanza. Que eso salte es correcto, no un fallo.
 */
function polarCap(geo: THREE.BufferGeometry, maxAngle: number) {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const idx = geo.index!;
  const out = new Set<number>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let f = 0; f < idx.count / 3; f++) {
    a.fromBufferAttribute(pos, idx.getX(f * 3));
    b.fromBufferAttribute(pos, idx.getX(f * 3 + 1));
    c.fromBufferAttribute(pos, idx.getX(f * 3 + 2));
    n.copy(b).sub(a).cross(c.sub(a)).normalize();
    if (n.y > Math.cos((maxAngle * Math.PI) / 180)) out.add(f);
  }
  return out;
}

/** Esfera bien soldada. */
function ball(radius: number, segments = 48, rings = 32) {
  const g = new THREE.SphereGeometry(radius, segments, rings);
  const w = weldGeometry(g, { computeNormals: false });
  g.dispose();
  return w;
}

/** Volumen exacto del casquete de una esfera de radio `r` cortado a altura `h`. */
function capVolume(r: number, h: number): number {
  return (Math.PI * h * h * (3 * r - h)) / 3;
}

describe("fitPlaneToFaces: el plano que define «Aplicar corte»", () => {
  const geo = box(40);

  it("sale del centroide y la normal de la región", () => {
    // Región = cara +Y. El plano debe ser y = +20 con normal +Y.
    const top = facesTowards(geo, new THREE.Vector3(0, 1, 0));
    const plane = fitPlaneToFaces(geo, top, IDENTITY);
    expect(plane.normal.y).toBeCloseTo(1, 5);
    expect(plane.normal.x).toBeCloseTo(0, 5);
    expect(plane.centroid.y).toBeCloseTo(20, 5);
    expect(plane.area).toBeCloseTo(1600, 2); // 40×40
  });

  it("el preview y el corte usan EXACTAMENTE el mismo plano", () => {
    // El preview dibuja `fitPlaneToFaces` y `splitThroughSelection` la llama
    // internamente. Si divergieran, el disco del preview mentiría. Se comprueba
    // contra la fórmula cerrada del casquete: con el plano que anuncia el
    // preview, la pieza se parte EXACTAMENTE en un casquete de volumen
    // π·h²(3r−h)/3. Si el preview y el corte usaran planos distintos, esta
    // comprobación fallaría.
    const R = 20;
    const sphere = ball(R);
    const base = toManifold(bakedWorldGeometry(sphere, IDENTITY));
    const faces = polarCap(sphere, 40);
    const plane = fitPlaneToFaces(sphere, faces, IDENTITY);

    expect(plane.normal.y).toBeCloseTo(1, 2);
    // El centroide cae DENTRO de la esfera: por eso el plano corta.
    expect(plane.centroid.y).toBeLessThan(R);
    expect(plane.centroid.y).toBeGreaterThan(0);

    const r = splitThroughSelection(base, sphere, faces, IDENTITY, 0);
    // Las dos mitades son el casquete y su complemento.
    // `capVolume` toma la ALTURA del casquete, que es R - y del plano, no la
    // coordenada y: confundirlas da 13897 en vez de 310 y parece un bug del
    // corte cuando es un bug del test.
    const altura = R - plane.centroid.y;
    const esperado = capVolume(R, altura);
    const menor = Math.min(...r.pieces.map((p) => p.volume()));
    const mayor = Math.max(...r.pieces.map((p) => p.volume()));
    // Tolerancia del 2%: la malla es un poliedro y la fórmula es del casquete
    // esférico exacto, así que siempre hay una diferencia de teselación. Lo
    // que se comprueba es que el corte cae donde dijo el preview, no que la
    // esfera sea perfecta.
    expect(Math.abs(menor - esperado) / esperado).toBeLessThan(0.02);
    expect(
      Math.abs(mayor - (base.volume() - esperado)) / esperado,
    ).toBeLessThan(0.02);
  });

  it("avisa si el plano no atraviesa la pieza", () => {
    // Caja de 40 mm con la región en la cara +Y: el plano y=20 es TANGENTE, no
    // atraviesa. Es el error que el usuario ve si pinta justo en la superficie
    // exterior, y tiene que explicarse en vez de dejar un corte mudo.
    const geo2 = box(40);
    const base = toManifold(bakedWorldGeometry(geo2, IDENTITY));
    const top = facesTowards(geo2, new THREE.Vector3(0, 1, 0));
    expect(() => splitThroughSelection(base, geo2, top, IDENTITY, 0)).toThrow(
      /no atraviesa la pieza|pinta la zona/i,
    );
  });
});

describe("splitThroughSelection: «Aplicar corte» parte la pieza en dos", () => {
  // Caja de 40 mm partida en diagonal por la arista +X/+Y. Al ser una arista
  // (no un centro), el plano cae por el interior y la divide en dos sólidos de
  // volumen exactamente conocido: 8000 (la esquina 20³) y 56000.
  const geo = box(40);
  const edge = new Set([
    ...facesTowards(geo, new THREE.Vector3(0, 1, 0)),
    ...facesTowards(geo, new THREE.Vector3(1, 0, 0)),
  ]);
  const base = () => toManifold(bakedWorldGeometry(geo, IDENTITY));
  const VOL = 64000;

  it("parte en dos mitades que encajan (deriva 0)", () => {
    const r = splitThroughSelection(base(), geo, edge, IDENTITY, 0);
    expect(r.pieces).toHaveLength(2);
    for (const p of r.pieces) expect(p.status()).toBe("NoError");
    const vols = r.pieces.map((p) => p.volume()).sort((x, y) => x - y);
    // Esquina 20×20×20 = 8000; el resto 64000 - 8000 = 56000.
    expect(vols[0]).toBeCloseTo(8000, 0);
    expect(vols[1]).toBeCloseTo(56000, 0);
    // Sin holgura no se pierde ni una gota: es la propiedad que garantiza que
    // las dos mitades se puedan volver a ensamblar impresas.
    expect(vols[0] + vols[1]).toBeCloseTo(VOL, 3);
    expect(r.lostVolume).toBeCloseTo(0, 3);
  });

  it("es un CORTE, no una extracción: la pieza menor es un 14% del total", () => {
    // La diferencia entre «Aplicar corte» y «Extraer pieza» es exactamente
    // esta: el corte reparte el volumen entre las dos mitades; la extracción
    // se lleva un tapón. Una versión antigua extruía la silueta de la región a
    // través del modelo y partía un cacho (118595.8 / 1.3 mm³) en vez de dos
    // mitades parejas: aquí la menor es el 12.5% del total, que es lo que cabe
    // en el otro lado del corte, y no un residuo.
    const r = splitThroughSelection(base(), geo, edge, IDENTITY, 0);
    const [menor, mayor] = r.pieces
      .map((p) => p.volume())
      .sort((x, y) => x - y);
    expect(mayor / menor).toBeCloseTo(7, 0);

    // El mismo pintado, extrayendo, da un tapón mucho más pequeño.
    const e = extractBySelection(mod, base(), geo, edge, IDENTITY, 2, 0);
    expect(e.extracted.volume() / e.remainder.volume()).toBeLessThan(0.1);
  });

  it("las mitades vienen ordenadas de mayor a menor", () => {
    // Sin orden, la lista de piezas saldría en orden arbitrario y el usuario
    // vería el color de acento cambiado entre dos ejecuciones iguales.
    const r = splitThroughSelection(base(), geo, edge, IDENTITY, 0);
    expect(r.pieces[0].volume()).toBeGreaterThan(r.pieces[1].volume());
  });

  it("la holgura crea el hueco entre las mitades y pierde material", () => {
    const sin = splitThroughSelection(base(), geo, edge, IDENTITY, 0);
    const con = splitThroughSelection(base(), geo, edge, IDENTITY, 0.4);
    // El hueco es una losa de la sección × el grosor: el «polvo» que el
    // cabezal se lleva y que no se puede imprimir.
    const lost = VOL - con.pieces.reduce((s, p) => s + p.volume(), 0);
    expect(lost).toBeGreaterThan(0);
    expect(lost).toBeLessThan(VOL * 0.01);
    expect(con.lostVolume).toBeCloseTo(lost, 6);
    expect(con.kerf).toBe(0.4);
    expect(sin.lostVolume).toBeLessThan(1);
    // Y las mitades con holgura son MENORES que sin ella.
    expect(con.pieces[0].volume()).toBeLessThan(sin.pieces[0].volume());
  });

  it("es determinista: el mismo corte da los mismos números", () => {
    const a = splitThroughSelection(base(), geo, edge, IDENTITY, 0.2);
    const b = splitThroughSelection(base(), geo, edge, IDENTITY, 0.2);
    expect(a.pieces.map((p) => p.volume())).toEqual(
      b.pieces.map((p) => p.volume()),
    );
  });
});

describe("trabajar en coordenadas de mundo", () => {
  it("una malla trasladada se corta donde está, no en el origen", () => {
    // Operar en coordenadas locales daría un corte desplazado: el booleano
    // se haría sobre la malla sin `matrixWorld` y el resultado no encajaría con
    // lo que se ve en pantalla.
    const geo = box(20);
    const matrix = new THREE.Matrix4().makeTranslation(100, 0, 0);
    const baked = bakedWorldGeometry(geo, matrix);
    // Soldada en mundo: la caja va de 90 a 110 en X.
    baked.computeBoundingBox();
    expect(baked.boundingBox!.min.x).toBeCloseTo(90, 3);
    expect(baked.boundingBox!.max.x).toBeCloseTo(110, 3);

    const base = toManifold(baked);
    // Y el corte con la matriz de mundo da un tapón en la cara +X real.
    const worldFaces = facesTowards(baked, new THREE.Vector3(1, 0, 0));
    const r = extractBySelection(mod, base, baked, worldFaces, IDENTITY, 1, 0);
    expect(r.extracted.volume()).toBeCloseTo(400, 0);
  });
});

describe("soupToManifold", () => {
  it("traduce el fallo de la biblioteca a un mensaje entendible", () => {
    // Sopa degenerada: un solo triángulo no es un sólido.
    const soup = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(() => soupToManifold(mod, soup)).toThrow(
      /no forma un sólido válido/i,
    );
  });

  it("acepta el mensaje custom", () => {
    const soup = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(() => soupToManifold(mod, soup, "mensaje propio")).toThrow(
      /mensaje propio/,
    );
  });
});

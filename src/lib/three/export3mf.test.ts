// Exportación a 3MF: estructura del ZIP, XML y colores por pieza.
//
// **Un 3MF mal formado no da ningún error en el navegador**: se descarga bien
// y el laminador lo rechaza en silencio. Por eso lo que se prueba aquí no es
// que la función devuelva bytes, sino que el archivo sea válido: que tenga los
// tres documentos obligatorios, que los índices de cada triángulo caigan dentro
// de su propia malla, que cada objeto apunte a un material existente y que
// `displaycolor` lleve el canal alfa.

import { describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import * as THREE from "three";
import { unzipSync, strFromU8 } from "three/addons/libs/fflate.module.js";
import { build3mf } from "./export3mf.js";
import { weldGeometry } from "./weld.js";
import { parse3MF } from "./threemf.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).DOMParser = DOMParser;

const NS_CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";

/** Caja centrada indexada, como la que produce el motor. */
function box(size: number) {
  const g = new THREE.BoxGeometry(size, size, size);
  const w = weldGeometry(g, { computeNormals: false });
  g.dispose();
  return w;
}

/** Abre el ZIP y devuelve el XML del modelo parseado con un DOM de verdad. */
function readModel(bytes: Uint8Array) {
  const files = unzipSync(bytes) as Record<string, Uint8Array>;
  const model = strFromU8(files["3D/3dmodel.model"]);
  const doc = new DOMParser().parseFromString(model, "application/xml");
  return { files, model, doc };
}

/**
 * Hijos DIRECTOS con ese tag. No se usa `getElementsByTagName` porque es
 * profundo ywould mezclar los `<vertex>` de todas las piezas.
 *
 * Se compara con `localName` y, si viene vacío, con `nodeName`: en algunos
 * parsers DOM el `localName` de un elemento sin prefijo dentro de un documento
 * con namespace sale como cadena vacía, y comparar solo con `localName` haría
 * que el helper no encontrara nada y el test pasara sin comprobar nada.
 */
function children(parent: any, tag: string): any[] {
  const out: any[] = [];
  for (let n = parent?.firstChild; n; n = n.nextSibling) {
    if (n.nodeType !== 1) continue;
    // `localName` es lo correcto, pero algunos parsers lo dan vacío para
    // elementos de un documento con namespace: se acepta también `nodeName`
    // (que incluye el prefijo) y se compara sin él.
    const local = n.localName || n.nodeName;
    const bare = n.nodeName.includes(":")
      ? n.nodeName.split(":").pop()
      : n.nodeName;
    if (local === tag || bare === tag) out.push(n);
  }
  return out;
}

/** Primer descendiente que casa con la ruta de tags. */
function find(doc: any, path: string[]): any | undefined {
  let node: any = doc.documentElement;
  for (const tag of path) {
    const next = children(node, tag)[0];
    if (!next) return undefined;
    node = next;
  }
  return node;
}

/** TODOS los descendientes que casan con la ruta de tags. */
function findAll(doc: any, path: string[]): any[] {
  const parent = find(doc, path.slice(0, -1));
  if (!parent) return [];
  return children(parent, path[path.length - 1]);
}

describe("build3mf: estructura del paquete", () => {
  const bytes = build3mf([
    { name: "caja", color: "#ff0000", geometry: box(10) },
  ]);

  it("es un ZIP legible con los tres documentos obligatorios", () => {
    // Estos tres archivos son los que exige el formato: sin ellos el laminador
    // abre el 3MF y no ve modelo.
    const files = unzipSync(bytes) as Record<string, Uint8Array>;
    expect(Object.keys(files)).toHaveLength(3);
    for (const required of [
      "[Content_Types].xml",
      "_rels/.rels",
      "3D/3dmodel.model",
    ]) {
      expect(files).toHaveProperty(required);
    }
  });

  it("[Content_Types].xml declara la extensión .model", () => {
    const files = unzipSync(bytes) as Record<string, Uint8Array>;
    const ct = strFromU8(files["[Content_Types].xml"]);
    expect(ct).toMatch(/Extension="model"/);
    expect(ct).toContain("3dmanufacturing");
  });

  it("_rels/.rels apunta al modelo raíz", () => {
    const files = unzipSync(bytes) as Record<string, Uint8Array>;
    const rels = strFromU8(files["_rels/.rels"]);
    expect(rels).toMatch(/Target="\/3D\/3dmodel\.model"/);
  });

  it("el modelo declara el namespace y las unidades", () => {
    const { doc } = readModel(bytes);
    const root = doc.documentElement!;
    expect(root.localName ?? root.tagName).toBe("model");
    expect(root.getAttribute("xmlns")).toBe(NS_CORE);
    expect(root.getAttribute("unit")).toBe("millimeter");
  });
});

describe("build3mf: geometría de cada objeto", () => {
  const bytes = build3mf([
    { name: "grande", color: "#112233", geometry: box(20) },
    { name: "pequeña", color: "#445566", geometry: box(10) },
  ]);
  const { doc } = readModel(bytes);

  it("hay un <object> por pieza, con id correlativo", () => {
    const objects = findAll(doc, ["resources", "object"]);
    // El id 1 lo ocupa <basematerials>, así que las piezas empiezan en 2.
    expect(objects.map((o: any) => o.getAttribute("id"))).toEqual(["2", "3"]);
  });

  it("cada objeto lleva su malla completa", () => {
    const objects = findAll(doc, ["resources", "object"]);
    const counts = objects.map((o: any) => {
      const mesh = children(o, "mesh")[0];
      return {
        vertices: children(children(mesh, "vertices")[0], "vertex").length,
        triangles: children(children(mesh, "triangles")[0], "triangle").length,
      };
    });
    // Caja de 20: 8 vértices y 12 triángulos. Caja de 10: los mismos, porque
    // el tamaño no cambia la topología.
    expect(counts).toEqual([
      { vertices: 8, triangles: 12 },
      { vertices: 8, triangles: 12 },
    ]);
  });

  it("los índices de cada triángulo caen dentro de SU malla", () => {
    // Este es el fallo silencioso clásico: si un objetoMixin los índices de
    // otro, el archivo se abre pero la pieza sale deformada o vacía, sin ningún
    // error en el laminador.
    for (const o of children(find(doc, ["resources"]), "object")) {
      const mesh = children(o, "mesh")[0];
      const vertices = children(children(mesh, "vertices")[0], "vertex").length;
      const triangles = children(children(mesh, "triangles")[0], "triangle");
      expect(triangles.length).toBeGreaterThan(0);
      for (const t of triangles) {
        for (const attr of ["v1", "v2", "v3"]) {
          const v = Number(t.getAttribute(attr));
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThan(vertices);
        }
      }
    }
  });

  it("el build lista todos los objetos, una vez cada uno", () => {
    const items = children(find(doc, ["build"]), "item");
    const objects = findAll(doc, ["resources", "object"]);
    expect(items.map((i: any) => i.getAttribute("objectid"))).toEqual(
      objects.map((o: any) => o.getAttribute("id")),
    );
  });
});

describe("build3mf: colores", () => {
  const bytes = build3mf([
    { name: "roja", color: "#ff0000", geometry: box(10) },
    { name: "azul", color: "#00ff00", geometry: box(10) },
  ]);
  const { doc } = readModel(bytes);

  it("displaycolor SIEMPRE lleva canal alfa (8 dígitos)", () => {
    // Sin canal alfa algunos visores rechazan el archivo entero. Es un
    // requisito del formato que no da error visible en el navegador.
    const bases = children(find(doc, ["resources", "basematerials"]), "base");
    expect(bases).toHaveLength(2);
    for (const b of bases) {
      expect(b.getAttribute("displaycolor")).toMatch(/^#[0-9A-F]{8}$/);
    }
  });

  it("el color es el de la pieza, en mayúsculas y con FF de alfa", () => {
    const bases = children(find(doc, ["resources", "basematerials"]), "base");
    expect(bases.map((b: any) => b.getAttribute("displaycolor"))).toEqual([
      "#FF0000FF",
      "#00FF00FF",
    ]);
  });

  it("cada objeto apunta a SU material con pid/pindex", () => {
    // Un pindex equivocado hace que todas las piezas salgan del mismo color
    // sin que nada falle: el usuario ve un 3MF monocromo y no sabe por qué.
    const objects = findAll(doc, ["resources", "object"]);
    for (let i = 0; i < objects.length; i++) {
      expect(objects[i].getAttribute("pid")).toBe("1");
      expect(objects[i].getAttribute("pindex")).toBe(String(i));
    }
  });

  it("acepta colores sin almohadilla y con minúsculas", () => {
    const b = build3mf([{ name: "x", color: "aabbcc", geometry: box(10) }]);
    const { doc } = readModel(b);
    const bases = children(find(doc, ["resources", "basematerials"]), "base");
    expect(bases[0].getAttribute("displaycolor")).toBe("#AABBCCFF");
  });

  it("un color inválido cae a gris en vez de romper el XML", () => {
    const b = build3mf([
      { name: "x", color: "no-es-un-color", geometry: box(10) },
    ]);
    const { doc } = readModel(b);
    const bases = children(find(doc, ["resources", "basematerials"]), "base");
    expect(bases[0].getAttribute("displaycolor")).toBe("#CCCCCCFF");
  });
});

describe("build3mf: XML escapado", () => {
  it("escapa los caracteres que romperían un atributo", () => {
    // Un nombre de pieza con comillas o `&` es legal en un STL y光泽 vale en
    // un laminador: si no se escapa, el atributo se cierra antes de tiempo y el
    // resto del XML desaparece.
    const b = build3mf([
      {
        name: 'peza "especial" & <raro>',
        color: "#123456",
        geometry: box(10),
      },
    ]);
    const { model } = readModel(b);
    expect(model).toContain("&quot;especial&quot;");
    expect(model).toContain("&amp;");
    expect(model).toContain("&lt;raro&gt;");
    // Y el XML sigue siendo válido: se puede volver a parsear.
    const { doc } = readModel(b);
    const object = find(doc, ["resources", "object"]);
    expect(object.getAttribute("name")).toBe('peza "especial" & <raro>');
  });
});

describe("ida y vuelta: lo que se exporta se puede volver a importar", () => {
  /** `parse3MF` espera el ZIP entero, no la entrada suelta. */
  function reparse(bytes: Uint8Array) {
    const whole = bytes.slice().buffer as ArrayBuffer;
    return parse3MF(whole, "export");
  }

  it("el parser de la app lee su propio 3MF sin perder geometría", () => {
    // Es la comprobación de que exportación e importación hablan el mismo
    // idioma: mismo nº de vértices y de triángulos, y las medidas correctas.
    const geo = box(20);
    const bytes = build3mf([{ name: "caja", color: "#ff8800", geometry: geo }]);
    const pieces = reparse(bytes);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].positions.length / 3).toBe(8);
    expect(pieces[0].index.length / 3).toBe(12);
    // Caja de 20 centrada: de -10 a 10.
    const xs = Array.from(pieces[0].positions).filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(-10, 3);
    expect(Math.max(...xs)).toBeCloseTo(10, 3);
  });

  it("conserva el nombre de la pieza", () => {
    const bytes = build3mf([
      { name: "engranaje-A.stl", color: "#ffffff", geometry: box(10) },
    ]);
    const pieces = reparse(bytes);
    expect(pieces[0].name).toContain("engranaje-A.stl");
  });

  it("exporta la geometría YA en coordenadas de mundo", () => {
    // La pieza se escribe tal como se ve, con su transformación aplicada: si
    // se exportara la geometría local, dos piezas movidas salirían superpuestas
    // al reimportarlas.
    const geo = box(10);
    const world = geo
      .clone()
      .applyMatrix4(new THREE.Matrix4().makeTranslation(50, 0, 0));
    const bytes = build3mf([
      { name: "movida", color: "#00ffff", geometry: world },
    ]);
    const pieces = reparse(bytes);
    const xs = Array.from(pieces[0].positions).filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(45, 3);
    expect(Math.max(...xs)).toBeCloseTo(55, 3);
  });
});

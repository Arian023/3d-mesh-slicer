// Parser 3MF (`threemf.ts`): unidades, transform acumulados y la extensión
// `production` con `p:path` a mallas externas.
//
// El `ThreeMFLoader` de three NO resuelve `p:path`, que es justo lo que
// exportan los laminadores (Bambu / Prusa / Creality), así que aquí hay un
// parser propio. Un 3MF mal leído no da error visible: la pieza aparece
// vacía o descolocada y no hay forma de saber por qué, de ahí que todo se
// compruebe con números.

import { beforeEach, describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { zipSync, strToU8 } from "three/addons/libs/fflate.module.js";
import * as THREE from "three";
import { parse3MF, parseTransform3MF } from "./threemf.js";

// El parser usa `DOMParser`, que en Node no existe. Se inyecta el de xmldom:
// es una implementación de DOM estándar, no un mock, así que lo que se prueba
// es el parser de verdad.
/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).DOMParser = DOMParser;

const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"';

/** Caja unitaria 10×10×10 como XML de 3MF (8 vértices, 12 triángulos). */
function boxXml(id: string, size = 10, name?: string): string {
  const s = size / 2;
  const v = [
    [-s, -s, -s],
    [s, -s, -s],
    [s, s, -s],
    [-s, s, -s],
    [-s, -s, s],
    [s, -s, s],
    [s, s, s],
    [-s, s, s],
  ]
    .map(([x, y, z]) => `      <vertex x="${x}" y="${y}" z="${z}"/>`)
    .join("\n");
  const t = [
    [0, 1, 2],
    [0, 2, 3],
    [4, 6, 5],
    [4, 7, 6],
    [0, 4, 5],
    [0, 5, 1],
    [1, 5, 6],
    [1, 6, 2],
    [2, 6, 7],
    [2, 7, 3],
    [3, 7, 4],
    [3, 4, 0],
  ]
    .map(([a, b, c]) => `      <triangle v1="${a}" v2="${b}" v3="${c}"/>`)
    .join("\n");
  return `<object id="${id}" type="model"${name ? ` name="${name}"` : ""}>
  <mesh>
    <vertices>
${v}
    </vertices>
    <triangles>
${t}
    </triangles>
  </mesh>
</object>`;
}

/** Envuelve recursos y build en un `<model>`. */
function modelXml(
  body: string,
  opts: { unit?: string; build?: string } = {},
): string {
  const { unit = "millimeter", build = '<item objectid="1"/>' } = opts;
  return `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unit}" ${NS}>
  <resources>
${body}
  </resources>
  <build>
    ${build}
  </build>
</model>`;
}

/** Empaqueta un ZIP 3MF mínimo (lo que devuelve un laminador). */
function pack(files: Record<string, string>): ArrayBuffer {
  const entries: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) entries[k] = strToU8(v);
  return zipSync(entries, { level: 0 }).buffer as ArrayBuffer;
}

/** 3MF de una sola pieza, como el más simple posible. */
function simple3MF(opts: { unit?: string; size?: number } = {}) {
  return pack({
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
    "3D/3dmodel.model": modelXml(boxXml("1", opts.size), {
      unit: opts.unit,
    }),
  });
}

describe("parse3MF: lectura básica", () => {
  it("devuelve una pieza por objeto del plato", () => {
    const pieces = parse3MF(simple3MF(), "modelo");
    expect(pieces).toHaveLength(1);
    expect(pieces[0].positions.length / 3).toBe(8);
    expect(pieces[0].index.length / 3).toBe(12);
  });

  it("usa el nombre del objeto, con el del archivo como prefijo", () => {
    const data = pack({
      "3D/3dmodel.model": modelXml(boxXml("1", 10, "engranaje"), {
        build: '<item objectid="1"/>',
      }),
    });
    const [piece] = parse3MF(data, "caja");
    expect(piece.name).toBe("caja » engranaje");
  });

  it("nombra «objeto N» si el 3MF no trae nombre", () => {
    const [piece] = parse3MF(simple3MF(), "caja");
    expect(piece.name).toBe("caja » objeto 1");
  });

  it("desambigua objetos con el mismo nombre", () => {
    // Dos piezas que se llaman igual no pueden solaparse en la lista: la UI
    // las distinguiría por nombre y el usuario no sabría cuál exportar.
    const data = pack({
      "3D/3dmodel.model": modelXml(
        `${boxXml("1", 10, "pieza")}\n${boxXml("2", 10, "pieza")}`,
        { build: '<item objectid="1"/><item objectid="2"/>' },
      ),
    });
    const pieces = parse3MF(data, "caja");
    expect(pieces).toHaveLength(2);
    expect(pieces[0].name).not.toBe(pieces[1].name);
  });
});

describe("parse3MF: unidades", () => {
  it("respeta `unit`: el mismo modelo en cm mide 10 veces más", () => {
    // Es el error clásico: un 3MF en centímetros importado como milímetros
    // sale 10 veces pequeño y no se ve hasta que no encaja en la cama.
    const mm = parse3MF(simple3MF({ unit: "millimeter", size: 10 }), "m");
    const cm = parse3MF(simple3MF({ unit: "centimeter", size: 10 }), "m");
    expect(mm[0].positions[0]).toBe(-5);
    expect(cm[0].positions[0]).toBe(-50);
  });

  it("convierte las demás unidades a mm", () => {
    for (const [unit, factor] of [
      ["meter", 1000],
      ["inch", 25.4],
    ] as const) {
      const [piece] = parse3MF(simple3MF({ unit, size: 1 }), "m");
      expect(piece.positions[0]).toBeCloseTo(-0.5 * factor, 3);
    }
  });

  it("una unidad desconocida cae a mm en vez de romper", () => {
    const [piece] = parse3MF(simple3MF({ unit: "parsec" }), "m");
    expect(piece.positions[0]).toBe(-5);
  });
});

describe("parse3MF: transforms acumulados", () => {
  it("aplica la transformación del item del build", () => {
    // Traslación de 100 en X. Es lo que hace que las piezas de un plato
    // multipieza，保持en su posición relativa.
    const data = pack({
      "3D/3dmodel.model": modelXml(boxXml("1", 10), {
        build: '<item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 0 0"/>',
      }),
    });
    const [piece] = parse3MF(data, "m");
    // x = ±5 + 100: el primer vértice de la caja es (-5,-5,-5).
    const at = (i: number, axis: number) => piece.positions[i * 3 + axis];
    // 8 vértices: x va de 95 a 105 y la Y no se mueve (-5..5).
    const xs = Array.from({ length: 8 }, (_, i) => at(i, 0));
    const ys = Array.from({ length: 8 }, (_, i) => at(i, 1));
    expect(Math.min(...xs)).toBe(95);
    expect(Math.max(...xs)).toBe(105);
    expect(Math.min(...ys)).toBe(-5);
    expect(Math.max(...ys)).toBe(5);
  });

  it("acumula transformaciones anidadas (objeto composed de otro)", () => {
    // Un componente con escala 2 dentro de un item escalado 3 da 6. Si el
    // parser no acumulara, la pieza saldría 3 veces más pequeña de lo que es.
    const data = pack({
      "3D/3dmodel.model": modelXml(
        `<object id="2" type="model">
  <components>
    <component objectid="1" transform="2 0 0 0 2 0 0 0 2 0 0 0"/>
  </components>
</object>
${boxXml("1", 10)}`,
        {
          build: '<item objectid="2" transform="3 0 0 0 3 0 0 0 3 0 0 0"/>',
        },
      ),
    });
    const [piece] = parse3MF(data, "m");
    // Caja de 10 escalada 2 y luego 3 = 60: x = ±30.
    expect(piece.positions[0]).toBe(-30);
  });

  it("una transformación inválida no rompe la carga", () => {
    const data = pack({
      "3D/3dmodel.model": modelXml(boxXml("1", 10), {
        build: '<item objectid="1" transform="basura"/>',
      }),
    });
    // Identidad: la pieza sale sin mover en vez de NaN por todas partes.
    const [piece] = parse3MF(data, "m");
    expect(piece.positions[0]).toBe(-5);
    expect(piece.positions.every((n) => Number.isFinite(n))).toBe(true);
  });
});

describe("parse3MF: extensión production con p:path", () => {
  /** 3MF con la malla en un fichero aparte, como los laminadores. */
  function external3MF() {
    const root = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${NS} xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <resources>
    <object id="1" type="model">
      <components>
        <component objectid="2" path="/3D/Objects/part1.model"/>
        <component objectid="3" path="Objects/part2.model"/>
      </components>
    </object>
  </resources>
  <build>
    <item objectid="1" transform="1 0 0 0 1 0 0 0 1 50 0 0"/>
  </build>
</model>`;
    const part = (id: number) => `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${NS}>
  <resources>
${boxXml(String(id), 10)}
  </resources>
  <build>
    <item objectid="${id}"/>
  </build>
</model>`;
    return pack({
      "3D/3dmodel.model": root,
      "3D/Objects/part1.model": part(2),
      "3D/Objects/part2.model": part(3),
    });
  }

  it("sigue los `p:path` a las mallas externas", () => {
    // Esto es lo que el `ThreeMFLoader` de three NO hace: sin esto, la pieza
    // sale vacía y no hay ningún error que lo explique.
    const pieces = parse3MF(external3MF(), "plato");
    expect(pieces).toHaveLength(2);
    for (const p of pieces) {
      expect(p.positions.length / 3).toBe(8);
      expect(p.index.length / 3).toBe(12);
    }
  });

  it("aplica el transform del build a las piezas externas", () => {
    const [first] = parse3MF(external3MF(), "plato");
    // x = ±5 + 50.
    expect(first.positions[0]).toBe(45);
  });

  it("avisa si falta una parte externa", () => {
    const data = pack({
      "3D/3dmodel.model": `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${NS} xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <resources>
    <object id="1" type="model">
      <components><component objectid="9" path="Objects/ausente.model"/></components>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`,
    });
    // El mensaje tiene que decir QUÉ falta, o el usuario no puede arreglarlo.
    expect(() => parse3MF(data, "plato")).toThrow(/falta la parte externa/i);
  });
});

describe("parse3MF: errores con mensaje útil", () => {
  it("sin modelo raíz en el ZIP", () => {
    // Un ZIP válido que no es un 3MF: tiene que decir que falta el modelo, no
    // reventar con un error de XML.
    const data = pack({ "LEEME.txt": "esto no es un 3mf" });
    expect(() => parse3MF(data, "m")).toThrow(/no se encontró el modelo raíz/i);
  });

  it("plato vacío", () => {
    const data = pack({ "3D/3dmodel.model": modelXml("", { build: "" }) });
    expect(() => parse3MF(data, "m")).toThrow(/no contiene piezas/i);
  });

  it("objeto inexistente en el build", () => {
    const data = pack({
      "3D/3dmodel.model": modelXml(boxXml("1"), {
        build: '<item objectid="99"/>',
      }),
    });
    expect(() => parse3MF(data, "m")).toThrow(/objeto id=99 inexistente/i);
  });

  it("XML mal formado", () => {
    const data = pack({ "3D/3dmodel.model": "<model><resources>" });
    expect(() => parse3MF(data, "m")).toThrow();
  });
});

describe('parse3MF: `printable="0"`', () => {
  it("ignora las piezas marcadas como no imprimibles", () => {
    // Un laminador exporta a veces la bandeja de soporte o piezas de prueba
    // con printable="0". Importarlas sería ruido para el usuario.
    const data = pack({
      "3D/3dmodel.model": modelXml(
        `${boxXml("1", 10, "buena")}\n${boxXml("2", 10, "soporte")}`,
        {
          build: '<item objectid="1"/><item objectid="2" printable="0"/>',
        },
      ),
    });
    const pieces = parse3MF(data, "m");
    expect(pieces).toHaveLength(1);
    expect(pieces[0].name).toContain("buena");
  });
});

describe("parse3MF: topes anti-bomba (seguridad)", () => {
  it("un ZIP que no es ZIP falla con mensaje útil", () => {
    const garbage = new Uint8Array([1, 2, 3, 4, 5]).buffer as ArrayBuffer;
    expect(() => parse3MF(garbage, "m")).toThrow(/no es un ZIP válido/i);
  });

  it("el total descomprimido tiene tope (zip-bomb)", () => {
    // 64 KB de ceros comprimen a casi nada: con tope inyectado de 1 KB el
    // guardián tiene que saltar sin necesidad de generar 1 GB de verdad.
    const big = pack({ "3D/3dmodel.model": "0".repeat(64 * 1024) });
    expect(() => parse3MF(big, "m", { maxDecompressedBytes: 1024 })).toThrow(
      /descomprimido supera el máximo/i,
    );
  });

  it("una malla con más triángulos del tope se rechaza", () => {
    // La caja trae 12 tris: con tope 10 el guardián tiene que saltar.
    expect(() => parse3MF(simple3MF(), "m", { maxTris: 10 })).toThrow(
      /máximo de 10 triángulos/i,
    );
  });

  it("un plato con más piezas del tope se rechaza", () => {
    const data = pack({
      "3D/3dmodel.model": modelXml(`${boxXml("1")}\n${boxXml("2")}`, {
        build: '<item objectid="1"/><item objectid="2"/>',
      }),
    });
    expect(() => parse3MF(data, "m", { maxPieces: 1 })).toThrow(
      /demasiadas piezas/i,
    );
  });

  it("un `p:path` con `..` se normaliza y resuelve dentro del ZIP", () => {
    // `3D/../3D/Objects/p.model` es la misma clave que `3D/Objects/p.model`:
    // sin normalización serían claves distintas y la pieza se perdería.
    const data = pack({
      "3D/3dmodel.model": `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${NS} xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <resources>
    <object id="1" type="model">
      <components><component objectid="2" path="3D/../3D/Objects/p.model"/></components>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`,
      "3D/Objects/p.model": modelXml(boxXml("2", 10)),
    });
    const pieces = parse3MF(data, "plato");
    expect(pieces).toHaveLength(1);
    expect(pieces[0].positions.length / 3).toBe(8);
  });

  it("un `p:path` que escapa del ZIP falla cerrado", () => {
    const data = pack({
      "3D/3dmodel.model": `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" ${NS} xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">
  <resources>
    <object id="1" type="model">
      <components><component objectid="9" path="../../evil.model"/></components>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>`,
    });
    expect(() => parse3MF(data, "plato")).toThrow(/falta la parte externa/i);
  });
});

describe("parseTransform3MF", () => {
  beforeEach(() => {
    /* sin estado compartido */
  });

  it("interpreta la convención de fila (m00..m33) como hace three", () => {
    // 3MF usa convención row-vector: los 12 valores se ordenan
    //   m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
    // así que la traslación está en las posiciones 9-11 (m30/m31/m32) y NO en
    // las últimas tres. `Matrix4.set` espera los valores en otro orden, y por
    // eso el parser los reordena. Si se leyera por columnas, una traslación en
    // X se aplicaría en Z y la pieza aparecería en el sitio equivocado sin que
    // salte ningún error.
    const m = parseTransform3MF("1 0 0 0 1 0 0 0 1 25 0 0");
    expect(m.elements[12]).toBe(25);
    expect(m.elements[13]).toBe(0);
    expect(m.elements[14]).toBe(0);
  });

  it("escala desde la fila correcta (m00, no m30)", () => {
    const m = parseTransform3MF("3 0 0 0 1 0 0 0 1 0 0 0");
    expect(m.elements[0]).toBe(3);
    expect(m.elements[12]).toBe(0);
  });

  it("traduce las tres coordenadas de traslación", () => {
    // m30 -> X, m31 -> Y, m32 -> Z, en ese orden.
    const m = parseTransform3MF("1 0 0 0 1 0 0 0 1 11 22 33");
    expect(m.elements[12]).toBe(11);
    expect(m.elements[13]).toBe(22);
    expect(m.elements[14]).toBe(33);
  });

  it("sin transformación devuelve identidad", () => {
    expect(Array.from(parseTransform3MF(null).elements)).toEqual(
      Array.from(new THREE.Matrix4().elements),
    );
  });

  it("una cadena con menos de 12 valores devuelve identidad", () => {
    const m = parseTransform3MF("1 0 0 0 0 1 0");
    expect(Array.from(m.elements)).toEqual(
      Array.from(new THREE.Matrix4().elements),
    );
  });
});

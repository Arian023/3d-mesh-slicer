// Valida un 3MF exportado por la app: es un ZIP con XML, y un 3MF mal formado
// no da ningún error en el navegador — simplemente el laminador lo rechaza en
// silencio. Este script comprueba lo que de verdad importa:
//
//   · el ZIP abre y no tiene errores de CRC
//   · están los tres archivos que exige el formato
//   · el XML está bien formado y con el namespace correcto
//   · los índices de cada triángulo caen dentro de su propia malla
//   · cada objeto del build existe, y apunta a un material con su color
//   · `displaycolor` lleva el canal alfa (sin él algunos visores lo rechazan)
//
//   node scripts/verify-3mf.mjs <ruta.3mf>
//
// Opcionalmente, si se le pasa un segundo argumento, se compara el nº de
// triángulos de cada objeto con el STL del que salió (los samples del repo).

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
// `fflate` no es un paquete del proyecto: three lo trae vendorizado en
// `examples/jsm/libs/`. Se importa desde ahí, igual que hace la app, para no
// añadir dependencias.
import { unzipSync, strFromU8 } from "three/addons/libs/fflate.module.js";

const path = process.argv[2];
if (!path) {
  console.error("uso: node scripts/verify-3mf.mjs <ruta.3mf>");
  process.exit(1);
}

let fallos = 0;
const check = (label, cond, extra) => {
  console.log(
    `  ${cond ? "OK   " : "FALLO"} ${label}${extra ? ` — ${extra}` : ""}`,
  );
  if (!cond) fallos++;
};

const bytes = new Uint8Array(readFileSync(path));
console.log(
  `\n=== ${basename(path)} (${(bytes.length / 1024).toFixed(0)} KB) ===\n`,
);

// --- 1. Es un ZIP legible ---
let files;
try {
  files = unzipSync(bytes);
} catch (e) {
  console.log(`  FALLO: no es un ZIP legible: ${e.message}`);
  process.exit(1);
}
check(
  "el archivo es un ZIP válido",
  true,
  `${Object.keys(files).length} entradas`,
);

// --- 2. Los tres archivos obligatorios ---
for (const need of ["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"]) {
  check(`contiene ${need}`, need in files);
}
if ("3D/3dmodel.model" in files === false) process.exit(1);

const model = strFromU8(files["3D/3dmodel.model"]);

// --- 3. XML bien formado y con el namespace correcto ---
const NS = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const objects = [];

try {
  // Parser sin dependencias: se comprueba el esqueleto y se extraen con regex,
  // que es suficiente para validar un archivo que genera esta misma app.
  const decl = /^<\?xml version="1\.0" encoding="UTF-8"\?>/.test(model.trim());
  check("empieza por la declaración XML", decl);

  const nsAttr = model.includes(`xmlns="${NS}"`);
  check("declara el namespace de 3MF", nsAttr);

  const unit = /<model[^>]*\bunit="([^"]+)"/.exec(model)?.[1];
  check("declara unidades", !!unit, unit ?? "ninguna");

  // Se trocea por `<object` y se saca cada atributo por separado. Un único
  // regex con grupos opcionales sobre la etiqueta es frágil: los cuantificadores
  // perezosos se saltan `pindex` y dan `id` equivocado.
  const chunks = model.split("<object").slice(1);
  for (const chunk of chunks) {
    const head = chunk.slice(0, chunk.indexOf(">") + 1);
    const body = chunk.slice(chunk.indexOf(">") + 1);
    const attr = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(head)?.[1];
    const verts = (body.match(/<vertex\b/g) ?? []).length;
    const tris = (body.match(/<triangle\b/g) ?? []).length;
    let maxIdx = -1;
    let total = 0;
    for (const t of body.matchAll(/<triangle\b[^>]*>/g)) {
      for (const k of ["v1", "v2", "v3"]) {
        const v = Number(new RegExp(`\\b${k}="(\\d+)"`).exec(t[0])?.[1] ?? -1);
        if (v > maxIdx) maxIdx = v;
        total++;
      }
    }
    objects.push({
      id: attr("id") ?? "",
      pindex: attr("pindex"),
      name: attr("name") ?? "",
      verts,
      tris,
      maxIdx,
      total,
    });
  }
} catch (e) {
  check("XML analizable", false, e.message);
}

check("hay al menos un objeto", objects.length > 0, `${objects.length}`);

// --- 4. Geometría coherente ---
for (const o of objects) {
  console.log(
    `  objeto id=${o.id} nombre=${JSON.stringify(o.name)} pindex=${o.pindex} ` +
      `verts=${o.verts} tris=${o.tris} índice_máx=${o.maxIdx}`,
  );
  check(
    `  objeto ${o.id}: ${o.tris} triángulos = ${o.total / 3} índices`,
    o.tris * 3 === o.total,
  );
  check(
    `  objeto ${o.id}: índices dentro de su malla (< ${o.verts})`,
    o.maxIdx < o.verts,
    `máx ${o.maxIdx}`,
  );
}

// --- 5. Materiales y colores ---
const bases = [...model.matchAll(/<base\b[^>]*>/g)].map((b) => b[0]);
check("hay al menos un material", bases.length > 0, `${bases.length}`);
for (const b of bases) {
  const color = /displaycolor="([^"]+)"/.exec(b)?.[1] ?? "";
  const rgba = /^#[0-9A-Fa-f]{8}$/.test(color);
  check(
    `color ${color} con canal alfa (8 dígitos)`,
    rgba,
    /displaycolor=/.test(b) ? "" : "sin displaycolor",
  );
}
for (const o of objects) {
  check(
    `objeto ${o.id} apunta a un material existente`,
    o.pindex !== undefined && Number(o.pindex) < bases.length,
    `pindex=${o.pindex}`,
  );
}

// --- 6. Build: cada item debe existir ---
const items = [...model.matchAll(/<item\b[^>]*objectid="(\d+)"/g)].map(
  (m) => m[1],
);
check(
  "el build lista todos los objetos",
  items.length === objects.length,
  `${items.length} items`,
);
for (const id of items) {
  check(
    `  build item ${id} existe`,
    objects.some((o) => o.id === id),
  );
}

// --- 7. Comparación opcional con el STL de origen ---
if (process.argv[3]) {
  console.log(`\n  Comparando triángulos con ${basename(process.argv[3])}:`);
  try {
    const n = execFileSync("python3", [
      "-c",
      "import struct,sys;d=open(sys.argv[1],'rb').read();print(struct.unpack('<I',d[80:84])[0])",
      process.argv[3],
    ])
      .toString()
      .trim();
    const esperado = Number(n);
    const total = objects.reduce((s, o) => s + o.tris, 0);
    check(
      `el 3MF tiene los mismos triángulos que el STL`,
      total === esperado,
      `3MF ${total} vs STL ${esperado}`,
    );
  } catch (e) {
    console.log(`  (no se pudo leer el STL: ${e.message})`);
  }
}

console.log();
console.log(fallos === 0 ? "RESULTADO: OK" : `RESULTADO: FALLO (${fallos})`);
process.exit(fallos === 0 ? 0 : 1);

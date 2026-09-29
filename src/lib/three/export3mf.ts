// Exportación a 3MF con colores.
//
// **No existe `ThreeMFExporter` en three r186** (comprobado: `ls
// node_modules/three/examples/jsm/exporters/`), así que el plan original era
// incorrecto al suponerlo. Un 3MF es un ZIP con XML dentro, y `fflate` (que
// three ya trae vendorizado en `examples/jsm/libs/fflate.module.js`) hace el
// ZIP. No hace falta ninguna dependencia nueva.
//
// Estructura mínima de un 3MF válido:
//   [Content_Types].xml    declara las extensiones del paquete
//   _rels/.rels             apunta al modelo
//   3D/3dmodel.model       recursos (malla + materiales) y build
//
// Colores: un `<basematerials>` con un `<base>` por color distinto, y cada
// `<object>` lo referencia con `pid`/`pindex`. Los sliceers como Bambu Studio
// leen eso y colorean la pieza en la previsualización.

import * as THREE from "three";
import { zipSync } from "three/addons/libs/fflate.module.js";
import type { ThreeEngine } from "./engine.js";

/** Una pieza a exportar: su color y su malla ya volcada a XML. */
interface PieceColor {
  name: string;
  color: string;
  /** El bloque `<mesh>...</mesh>` de esta pieza, ya formateado. */
  meshXml: string;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>`;

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>`;

/** Escapa lo que no puede ir literal en un atributo XML. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * `#RRGGBB` -> `#RRGGBBFF`. El canal alfa es obligatorio en `displaycolor`:
 * si falta, algunos visores lo rechazan.
 */
function toDisplayColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return m ? `#${m[1].toUpperCase()}FF` : "#CCCCCCFF";
}

/** Vuelca una geometría indexada (o no) a XML de 3MF. */
function meshXml(geo: THREE.BufferGeometry, indent: string): string {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const lines: string[] = [];

  // OJO: `<vertices>` y `<triangles>` van DENTRO de un `<mesh>`, que es lo que
  // exige el esquema del core de 3MF:
  //   <object id=".." type="model"><mesh><vertices/><triangles/></mesh></object>
  // Sin el envoltorio `<mesh>` el archivo se descarga bien, se abre sin
  // complaining en el visor, pero el laminador lo rechaza porque la malla no
  // está en el sitio del esquema. El validador anterior (scripts/verify-3mf.mjs)
  // no lo miraba: solo contaba `<vertex>` y `<triangle>`.
  lines.push(`${indent}<mesh>`);

  lines.push(`${indent}  <vertices>`);
  for (let i = 0; i < n; i++) {
    // 6 decimales: de sobra para mm y mantiene el archivo manejable.
    lines.push(
      `${indent}    <vertex x="${pos.getX(i).toFixed(6)}" y="${pos
        .getY(i)
        .toFixed(6)}" z="${pos.getZ(i).toFixed(6)}"/>`,
    );
  }
  lines.push(`${indent}  </vertices>`);

  lines.push(`${indent}  <triangles>`);
  const hasIndex = !!geo.index;
  const triCount = hasIndex ? geo.index!.count / 3 : n / 3;
  for (let t = 0; t < triCount; t++) {
    const a = hasIndex ? geo.index!.getX(t * 3) : t * 3;
    const b = hasIndex ? geo.index!.getX(t * 3 + 1) : t * 3 + 1;
    const c = hasIndex ? geo.index!.getX(t * 3 + 2) : t * 3 + 2;
    lines.push(`${indent}    <triangle v1="${a}" v2="${b}" v3="${c}"/>`);
  }
  lines.push(`${indent}  </triangles>`);
  lines.push(`${indent}</mesh>`);
  return lines.join("\n");
}

/**
 * Construye el XML del modelo 3MF con una `<object>` por pieza y su color.
 * `unit="millimeter"` porque la app trabaja en las unidades del STL, que
 * habitualmente son mm (y es lo que asumen los laminadores).
 */
function modelXml(pieces: PieceColor[]): string {
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    '<model unit="millimeter" xml:lang="es-ES" ' +
      'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
  );
  lines.push('  <metadata name="Application">3D Mesh Slicer</metadata>');
  lines.push("  <resources>");

  // Un <base> por color distinto. El id del grupo es 1 y cada pieza apunta a
  // su índice con pindex.
  lines.push('    <basematerials id="1">');
  for (const p of pieces) {
    lines.push(
      `      <base name="${esc(p.name)}" displaycolor="${toDisplayColor(p.color)}"/>`,
    );
  }
  lines.push("    </basematerials>");

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const objectId = i + 2; // el 1 lo ocupa basematerials
    lines.push(
      `    <object id="${objectId}" type="model" pid="1" pindex="${i}" name="${esc(p.name)}">`,
    );
    lines.push(p.meshXml);
    lines.push("    </object>");
  }

  lines.push("  </resources>");
  lines.push("  <build>");
  for (let i = 0; i < pieces.length; i++) {
    lines.push(`    <item objectid="${i + 2}"/>`);
  }
  lines.push("  </build>");
  lines.push("</model>");
  return lines.join("\n");
}

function saveBlob(bytes: Uint8Array, filename: string) {
  // Los navegadores recientes aceptan `Uint8Array` en `Blob`; se copia para
  // no depender de ello.
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], {
    type: "model/3mf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function safeName(name: string): string {
  return (
    name
      .replace(/\.(stl|3mf|obj)$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim() || "modelo"
  );
}

/** Una pieza ya volcada a XML: lo que `build3mf` necesita. */
export interface ExportablePiece {
  name: string;
  /** Color en `#RRGGBB`. */
  color: string;
  /** Geometría en coordenadas de mundo. */
  geometry: THREE.BufferGeometry;
}

/**
 * Construye el ZIP 3MF (sin DOM ni descarga) a partir de las piezas ya
 * colocadas en coordenadas de mundo.
 *
 * Va separada de `export3mf` a propósito: lo que se tiene que poder PROBAR es
 * el contenido del archivo, y un 3MF mal formado no da ningún error en el
 * navegador — se descarga bien y el laminador lo rechaza en silencio. Con los
 * bytes en la mano se puede comprobar la estructura, los índices y los colores.
 */
export function build3mf(pieces: ExportablePiece[]): Uint8Array {
  const xmlPieces = pieces.map((p) => {
    const geo = p.geometry;
    geo.deleteAttribute("normal");
    geo.deleteAttribute("uv");
    geo.deleteAttribute("color");
    return { name: p.name, color: p.color, meshXml: meshXml(geo, "      ") };
  });
  const str = (s: string) => new TextEncoder().encode(s);
  return zipSync(
    {
      "[Content_Types].xml": str(CONTENT_TYPES),
      "_rels/.rels": str(RELS),
      "3D/3dmodel.model": str(modelXml(xmlPieces)),
    },
    // Nivel 0 (sin comprimir): un 3MF es un ZIP de un solo uso y comprimir el
    // XML cuesta CPU para un archivo que se genera una vez y se borra.
    { level: 0 },
  );
}

/**
 * Exporta todas las piezas visibles a un único archivo 3MF conservando el
 * color de cada una. Devuelve el nombre del archivo.
 */
export function export3mf(engine: ThreeEngine, filename?: string): string {
  const targets = engine.pieces.filter((p) => p.mesh.visible);
  if (targets.length === 0) {
    throw new Error("No hay piezas visibles para exportar.");
  }

  const pieces = targets.map((p) => ({
    name: p.name,
    color: p.color,
    // Se exporta la geometría tal como se ve, con la transformación de mundo
    // aplicada: igual que el STL.
    geometry: p.mesh.geometry.clone().applyMatrix4(p.mesh.matrixWorld),
  }));

  const name = `${safeName(filename ?? targets[0].name)}.3mf`;
  saveBlob(build3mf(pieces), name);
  for (const p of pieces) p.geometry.dispose();
  return name;
}

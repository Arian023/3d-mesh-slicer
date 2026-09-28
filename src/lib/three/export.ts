// Fase 5: exportación STL (binario) por pieza o del conjunto.

import * as THREE from "three";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import type { ThreeEngine } from "./engine.js";

const exporter = new STLExporter();

function saveDataView(data: DataView, filename: string) {
  const bytes = new Uint8Array(
    data.buffer,
    data.byteOffset,
    data.byteLength,
  ).slice();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "model/stl" });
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
  const base =
    name
      .replace(/\.(stl|3mf|obj)$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim() || "pieza";
  return `${base}.stl`;
}

/** Exporta una pieza aplicando su transformación de mundo (tal como se ve). */
export function exportPiece(engine: ThreeEngine, id: string): string {
  const piece = engine.pieces.find((p) => p.id === id);
  if (!piece) throw new Error("Pieza no encontrada.");
  const geo = piece.mesh.geometry.clone().applyMatrix4(piece.mesh.matrixWorld);
  geo.deleteAttribute("color");
  geo.deleteAttribute("uv");
  const data = exporter.parse(new THREE.Mesh(geo), {
    binary: true,
  }) as DataView;
  const filename = safeName(piece.name);
  saveDataView(data, filename);
  geo.dispose();
  return filename;
}

/** Exporta todas las piezas visibles como archivos .stl independientes. */
export async function exportAll(engine: ThreeEngine): Promise<string[]> {
  const targets = engine.pieces.filter((p) => p.mesh.visible);
  if (targets.length === 0)
    throw new Error("No hay piezas visibles para exportar.");
  const names: string[] = [];
  for (const p of targets) {
    names.push(exportPiece(engine, p.id));
    // Pausa para que el navegador no bloquee descargas múltiples.
    await new Promise((r) => setTimeout(r, 350));
  }
  return names;
}

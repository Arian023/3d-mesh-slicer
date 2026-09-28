// «Combinar piezas»: une todas las piezas visibles en una sola.
//
// Va en el worker como el resto del CSG: unir 300k caras cuesta lo mismo que
// un corte. La geometría se manda suelta por pieza, sin booleano, y el worker
// decide si concatenar o hacer `union` real:
//
//  · Si las piezas NO se tocan entre sí, concatenar es exacto e instantáneo,
//    y el volumen resultante es la suma de los volúmenes.
//  · Si se solapan o se tocan, hay que pasar por booleo, que puede fundir
//    material si hay intersección real. En ese caso se avisa en vez de
//    mentir: el usuario decide si lo quiere.

import type { ThreeEngine } from "./engine.js";
import { triangleCount } from "./engine.js";
import { geometryToBuffers, type CsgGeometry } from "./csg-protocol.js";
import { runCsg } from "./csg-client.js";

export interface MergeResult {
  count: number;
  tris: number;
  volume: number;
  /** Aviso sobre si hubo que usar booleano real. */
  note: string;
}

export async function mergeAllPieces(
  engine: ThreeEngine,
  onProgress: (label: string) => void,
): Promise<MergeResult> {
  const targets = engine.pieces.filter((p) => p.mesh.visible);
  if (targets.length < 2) {
    throw new Error("Hacen falta al menos dos piezas visibles para combinar.");
  }

  onProgress("Preparando piezas…");
  const parts: CsgGeometry[] = [];
  for (const p of targets) {
    const world = p.mesh.geometry.clone().applyMatrix4(p.mesh.matrixWorld);
    parts.push(geometryToBuffers(world));
    world.dispose();
  }

  const out = await runCsg(
    {
      op: "merge",
      positions: parts[0].positions,
      index: parts[0].index,
      extra: parts.slice(1),
    },
    onProgress,
  );

  const name =
    targets[0].name.replace(/\.(stl|3mf|obj)$/i, "") + " (combinada)";
  const color = targets[0].color;
  for (const p of targets) engine.removePiece(p.id);
  const piece = await engine.addGeometry(out.geometries[0], name, color);
  engine.setActivePiece(piece.id);

  return {
    count: targets.length,
    tris: triangleCount(piece.mesh.geometry),
    volume: out.volumes[0] ?? 0,
    note:
      out.lostVolume > 0.01
        ? `Se ha fundido material en las uniones (${out.lostVolume.toFixed(1)} mm³): las piezas se solapaban.`
        : "Las piezas no se tocaban: la unión es exacta.",
  };
}

// Worker de CSG: todo lo caro (convertir a Manifold y los booleanos) se
// ejecuta aquí y NO en el hilo principal.
//
// Por qué es obligatorio y no una optimización: medido sobre un escaneo real
// de 300 000 caras (llave inglesa, 15 MB) con `scripts/bench-csg.mjs`:
//   convertir a Manifold   1256 ms
//   corte por plano         412 ms
//   extraer tapón          3902 ms   <- casi 4 s de pantalla congelada
//   partir en dos          1271 ms
// Con eso en el hilo principal la UI se cuelga varios segundos y no hay forma
// de preview ni de cancelar. Aquí solo se manda el resultado.

import * as THREE from "three";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { getManifoldModule, setWasmUrl } from "manifold-3d/lib/wasm.js";
import {
  bakedWorldGeometry,
  buildPinSoup,
  expandSoupForClearance,
  extractBySelection,
  geometryToManifold,
  manifoldToGeometry,
  soupToManifold,
  splitThroughSelection,
  type Manifold,
  type ManifoldModule,
} from "./manifold-core.js";
import type { CsgRequest, CsgResponse } from "./csg-protocol.js";

let modPromise: Promise<ManifoldModule> | null = null;

/** El WASM se carga una sola vez y se reutiliza para todas las operaciones. */
function manifold(): Promise<ManifoldModule> {
  if (!modPromise) {
    setWasmUrl(wasmUrl);
    modPromise = getManifoldModule();
  }
  return modPromise;
}

const send = (msg: CsgResponse, transfer?: Transferable[]) => {
  // En un worker `postMessage` acepta la lista de transferibles, pero la
  // declaración global de TypeScript lo tipa como `Window` (que solo admite
  // `targetOrigin`). El cast local evita tener que añadir la lib `WebWorker`
  // al tsconfig de la app, que usa DOM.
  const post = (
    self as unknown as {
      postMessage: (m: unknown, t?: Transferable[]) => void;
    }
  ).postMessage.bind(self);
  post(msg, transfer ?? []);
};

/** Aviso de progreso: el worker va contando pasos durante una operación. */
const progress = (id: number, label: string) =>
  send({ id, ok: true, progress: label });

/** Reconstruye la geometría que llega del hilo principal. */
function toGeometry(req: CsgRequest): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(req.positions, 3));
  geo.setIndex(new THREE.BufferAttribute(req.index, 1));
  return geo;
}

/** Vuelca un Manifold a buffers planos para devolverlos. */
function dump(m: Manifold) {
  const geo = manifoldToGeometry(m);
  const out = {
    positions: new Float32Array(
      geo.attributes.position.array as ArrayLike<number>,
    ),
    index: new Uint32Array(geo.index!.array as ArrayLike<number>),
  };
  geo.dispose();
  return out;
}

function run(req: CsgRequest): void {
  manifold()
    .then((mod) => handle(mod, req))
    .catch((err: unknown) => {
      send({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
}

async function handle(mod: ManifoldModule, req: CsgRequest): Promise<void> {
  const geo = toGeometry(req);
  const matrix = new THREE.Matrix4(); // el worker trabaja en coords. de mundo

  try {
    // La geometría llega sin normal/uv ni soldar; `bakedWorldGeometry` la
    // suelda y calcula normales, que es lo que necesitan tanto Manifold como
    // `buildPinSoup` (que lee los índices de `geo`).
    progress(req.id, "Preparando…");
    const baked = bakedWorldGeometry(geo, matrix);
    const base = geometryToManifold(mod, baked);
    const volumeBefore = base.volume();
    const faces = req.faces ? new Set(req.faces) : new Set<number>();

    const reply = (parts: Manifold[], area: number, kerf: number) => {
      const dumps = parts.map(dump);
      send(
        {
          id: req.id,
          ok: true,
          geometries: dumps,
          result: {
            volumes: parts.map((p) => p.volume()),
            area,
            lostVolume:
              volumeBefore - parts.reduce((s, p) => s + p.volume(), 0),
            kerf,
            volumeBefore,
          },
        },
        // Transferir los buffers evita copiarlos: sin esto, 300k caras van y
        // vuelven dos veces por structuredClone.
        dumps.flatMap((d) => [d.positions.buffer, d.index.buffer]),
      );
    };

    switch (req.op) {
      case "splitPlane": {
        progress(req.id, "Cortando…");
        const n = req.normal ?? [0, 1, 0];
        const [plus, minus] = base.splitByPlane(n, req.offset ?? 0);
        if (plus.isEmpty() || minus.isEmpty()) {
          throw new Error(
            "El plano no atraviesa el modelo: ajusta el desplazamiento.",
          );
        }
        reply([plus, minus], 0, 0);
        break;
      }

      case "through": {
        progress(req.id, "Midiendo la región…");
        const r = splitThroughSelection(
          mod,
          base,
          geo,
          faces,
          matrix,
          req.clearance ?? 0,
        );
        reply(r.pieces, r.area, r.kerf);
        break;
      }

      case "plug": {
        progress(req.id, "Midiendo la región…");
        const r = extractBySelection(
          mod,
          base,
          geo,
          faces,
          matrix,
          req.depth ?? 1,
          req.clearance ?? 0,
        );
        reply([r.remainder, r.extracted], r.area, 0);
        break;
      }

      case "separate": {
        progress(req.id, "Analizando sólidos…");
        // Orden estable de mayor a menor volumen: la lista de piezas tiene que
        // ser predecible (la cabeza suele ser la más grande).
        const parts = [...base.decompose()].sort(
          (a, b) => b.volume() - a.volume(),
        );
        reply(parts.length > 1 ? parts : [base], 0, 0);
        break;
      }

      case "joint": {
        progress(req.id, "Tallando la hembra…");
        const depth = req.depth ?? 1;
        const c = Math.max(req.clearance ?? 0, 0);
        const pin = soupToManifold(
          mod,
          buildPinSoup(geo, faces, matrix, depth, depth).positions,
        );
        if (pin.isEmpty()) throw new Error("El macho generado está vacío.");
        const cutter = soupToManifold(
          mod,
          expandSoupForClearance(
            buildPinSoup(geo, faces, matrix, c, depth + c),
            c,
          ),
        );
        const pocket = base.subtract(cutter);
        if (pocket.isEmpty()) {
          throw new Error("El bolsillo vació la pieza: reduce el relieve.");
        }
        reply([pocket, pin], 0, 0);
        break;
      }

      default: {
        throw new Error(`Operación desconocida: ${String(req.op)}`);
      }
    }
  } catch (err) {
    send({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    geo.dispose();
  }
}

self.addEventListener("message", (ev: MessageEvent<CsgRequest>) => {
  run(ev.data);
});

// Prueba de carga de un ESCANEO REAL (no del repo): 300 000 triángulos.
//
// Es el caso que manda en las decisiones de rendimiento: los `samples/` del
// repo sonFigures de ~5 000 caras y no detectan un problema de escala. Aquí se
// carga un STL de verdad por el MISMO pipeline de la app y se comprueba que:
//
//   1. la soldadura aguanta (el STL son ~900 000 vértices sin soldar),
//   2. la malla es un sólido válido para Manifold,
//   3. la adyacencia queda completa (si no, Región deja de funcionar),
//   4. el raycast por BVH responde, que es lo que hace posible pintar.
//
// El archivo NO forma parte del repo (`.gitignore` ignora `*.stl` salvo
// `samples/`). Si no está, la prueba se salta con un motivo claro en vez de
// fallar: es un fichero del usuario, no una dependencia del proyecto.
//
// Para ejecutarla:
//   MESH_SCAN_STL=/ruta/al/escaneo.stl pnpm test

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import * as THREE from "three";
import Manifold from "manifold-3d";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { weldGeometry } from "./weld.js";
import { SelectionManager, type StdMesh } from "./selection.js";
import { bakedWorldGeometry, geometryToManifold } from "./manifold-core.js";

/**
 * Dónde está el escaneo. Si se define `MESH_SCAN_STL` esa ruta es la ÚNICA que
 * se mira: así una errata se ve como «no encuentro este fichero» en vez de
 * que la prueba se salte en silencio usando otro archivo. Sin la variable se
 * buscan las rutas habituales de este proyecto.
 */
const RUTAS_HABITUALES = ["/home/arian/Descargas/Spanner-stl/Spanner-stl.stl"];
const explicito = process.env.MESH_SCAN_STL;
const candidatas = explicito ? [explicito] : RUTAS_HABITUALES;

const ruta = candidatas.find((p) => existsSync(p));
const motivo = ruta
  ? ""
  : explicito
    ? `MESH_SCAN_STL apunta a «${explicito}», que no existe.`
    : `No hay STL de escaneo. Define MESH_SCAN_STL=<ruta> para incluir esta prueba.`;

const describeScan = ruta ? describe : describe.skip;

describeScan("escaneo real: carga, soldadura y BVH a escala", () => {
  it(`carga ${basename(ruta ?? "el STL")} y lo deja listo para cortar`, async () => {
    const mod = await Manifold();
    mod.setup();

    const bytes = readFileSync(ruta!);
    const mb = statSync(ruta!).size / 1e6;
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;

    const t0 = performance.now();
    const raw = new STLLoader().parse(buffer);
    const tLoad = performance.now() - t0;

    // El STL es sopa: 3 vértices por triángulo.
    const tri = raw.attributes.position.count / 3;
    expect(raw.index, "STLLoader devolvió geometría indexada").toBeNull();
    expect(tri).toBeGreaterThan(100_000);

    // Soldadura: de 3·N vértices a una fracción. Aquí es donde se cae el
    // tamaño real de un escaneo.
    const t1 = performance.now();
    const geo = weldGeometry(raw);
    const tWeld = performance.now() - t1;
    const verts = geo.attributes.position.count;
    expect(geo.index).not.toBeNull();
    expect(verts).toBeLessThan(raw.attributes.position.count * 0.5);

    // Manifold: tiene que aceptarlo o no se puede cortar.
    const t2 = performance.now();
    const m = geometryToManifold(
      mod,
      bakedWorldGeometry(geo, new THREE.Matrix4()),
    );
    const tMan = performance.now() - t2;
    expect(m.status()).toBe("NoError");
    expect(m.volume()).toBeGreaterThan(0);

    // Adyacencia: la condición para que Región/Suavizar funcionen.
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    mesh.updateMatrixWorld(true);
    const sel = new SelectionManager();
    sel.ensure(mesh);
    const data = sel.data(mesh)!;
    let conVecino = 0;
    for (const [, n] of data.adjacency) if (n.length > 0) conVecino++;
    const ratio = conVecino / data.faceCount;
    expect(
      ratio,
      "adyacencia incompleta: Región no funcionaría",
    ).toBeGreaterThan(0.99);

    // Raycast por BVH: el O(1) que hace posible el hover por encima de
    // HOVER_MAX_FACES.
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e6);
    geo.computeBoundingBox();
    const center = geo.boundingBox!.getCenter(new THREE.Vector3());
    const radius = geo.boundingBox!.getSize(new THREE.Vector3()).length() / 2;
    camera.position
      .copy(center)
      .add(new THREE.Vector3(radius * 1.6, radius * 0.6, radius * 1.6));
    camera.lookAt(center);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const tRay = performance.now();
    const preview = sel.previewRegion(
      mesh as StdMesh,
      camera,
      new THREE.Vector2(0, 0),
      30,
    );
    const msRay = performance.now() - tRay;
    expect(
      preview,
      "el raycast no impactó: la cámara no encuadró la pieza",
    ).not.toBeNull();

    // above HOVER_MAX_FACES el preview cae a la cara suelta: es un raycast,
    // no un flood fill, así que no puede tardar.
    const facetado = data.faceCount > 60_000;
    if (facetado) expect(preview!.size).toBe(1);
    expect(msRay).toBeLessThan(50);

    console.log(
      `    ${basename(ruta!)}: ${mb.toFixed(1)} MB · ${tri.toLocaleString("es")} tris ` +
        `→ ${verts.toLocaleString("es")} verts soldados · ` +
        `carga ${tLoad.toFixed(0)} ms · soldadura ${tWeld.toFixed(0)} ms · ` +
        `Manifold ${tMan.toFixed(0)} ms · preview ${msRay.toFixed(1)} ms ` +
        `${facetado ? "[facetado]" : ""} · ${m.decompose().length} sólido(s)`,
    );
  }, 120_000);
});

if (!ruta) {
  it("se salta la prueba de escaneo si no hay STL", () => {
    console.log(`    (omitida: ${motivo})`);
    expect(true).toBe(true);
  });
}

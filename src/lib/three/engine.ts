// Motor Three.js: escena, cámara, luces, grid, OrbitControls,
// TransformControls, carga STL y gestión de piezas.
// Diseñado para extenderse en Fase 2 (BVH/selección) y Fase 3+ (Manifold).

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { weldGeometry } from "./weld.js";
import type { TransformMode } from "../stores.svelte.js";
import { SelectionManager, patchBVH } from "./selection.js";
import type { CutPlane } from "./manifold-core.js";
import {
  history,
  snapshotPiece,
  type SceneSnapshot,
} from "../history.svelte.js";
import { parse3MF } from "./threemf.js";
import {
  checkUploadSize,
  MAX_PIECES_PER_FILE,
  MAX_TRIS_PER_PIECE,
} from "./limits.js";

export interface Piece {
  id: string;
  name: string;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  color: string;
}

export interface EngineEvents {
  onPiecesChanged: () => void;
  onStatus: (msg: string) => void;
}

const PALETTE = [
  "#6750a4",
  "#006a6a",
  "#984061",
  "#4c662b",
  "#904b3c",
  "#3f5285",
];

/**
 * Nº de triángulos honesto con geometría indexada o sopa: tras
 * `mergeVertices`/Manifold hay índice y `position.count/3` contaría vértices
 * (un cubo de 12 tris con 8 vértices diría "3"). Con índice manda `index.count`.
 */
export function triangleCount(geo: THREE.BufferGeometry): number {
  const n = geo.index ? geo.index.count : geo.attributes.position.count;
  return Math.round(n / 3);
}

let pieceCounter = 0;

export class ThreeEngine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  orbit: OrbitControls;
  transform: TransformControls;
  /** Disco translúcido que marca el plano del corte (Fase 11). */
  cutPlane: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** Contorno del disco del corte: se lee mejor que subir la opacidad. */
  cutPlaneEdge: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  /** Tapas locales de la extracción, en coordenadas de mundo. */
  extractionPreview: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshBasicMaterial
  > | null = null;
  pieces: Piece[] = [];
  activePieceId: string | null = null;
  events: EngineEvents;
  readonly selection = new SelectionManager();
  private loader = new STLLoader();
  private raycaster = new THREE.Raycaster();
  private container: HTMLElement;
  /** Instantánea previa a un arrastre del gizmo (solo se publica si hubo cambio). */
  private pendingTransform: SceneSnapshot | null = null;
  private transformChanged = false;
  // TransformControls.mode conserva "translate" incluso tras detach().
  // Guardar aparte si la herramienta está realmente activada.
  private transformMode: TransformMode = null;

  constructor(container: HTMLElement, events: EngineEvents) {
    this.container = container;
    this.events = events;
    patchBVH();

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(this.renderer.domElement);

    this.scene.background = null;

    this.camera = new THREE.PerspectiveCamera(
      50,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      5000,
    );
    this.camera.position.set(90, 70, 110);

    // Iluminación para inspección de superficies.
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444455, 1.1);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(80, 120, 60);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xcfd8ff, 0.7);
    fill.position.set(-90, 40, -70);
    this.scene.add(fill);

    // Cuadrícula de referencia.
    const grid = new THREE.GridHelper(200, 40, 0x8a7fc0, 0x3c3a4a);
    grid.position.y = -0.01;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    this.scene.add(grid);

    const axes = new THREE.AxesHelper(30);
    this.scene.add(axes);

    // Vista previa del corte: un disco translúcido que marca el plano por el
    // que se va a partir la pieza. Se crea una vez y se mueve; recrearlo cada
    // vez que cambia la selección generaría basura en la GPU.
    this.cutPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        color: 0x00e5ff,
        transparent: true,
        // Translúcido y sin escribir en el buffer de profundidad: es un
        // auxiliar, no debe tapar el modelo ni crear artefactos al orbitar.
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.cutPlane.visible = false;
    this.cutPlane.renderOrder = 2;
    this.scene.add(this.cutPlane);

    // Borde del disco: con el relleno al 14% el plano se distingue mejor con
    // una línea nítida que si se sube la opacidad y tapa la pieza.
    this.cutPlaneEdge = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-0.5, -0.5, 0),
        new THREE.Vector3(0.5, -0.5, 0),
        new THREE.Vector3(0.5, 0.5, 0),
        new THREE.Vector3(-0.5, 0.5, 0),
      ]),
      new THREE.LineBasicMaterial({
        color: 0x00e5ff,
        transparent: true,
        opacity: 0.9,
      }),
    );
    this.cutPlaneEdge.visible = false;
    this.cutPlaneEdge.renderOrder = 3;
    this.scene.add(this.cutPlaneEdge);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;

    this.transform = new TransformControls(
      this.camera,
      this.renderer.domElement,
    );
    this.transform.setSize(0.9);
    this.transform.addEventListener("dragging-changed", (e) => {
      this.orbit.enabled = !(e as unknown as { value: boolean }).value;
    });
    // Historial del gizmo: se guarda el estado al agarrar y solo se publica
    // al soltar si el objeto cambió (evita pasos vacíos por clics sin arrastre).
    this.transform.addEventListener("mouseDown", () => {
      this.pendingTransform = this.takeSnapshot();
      this.transformChanged = false;
    });
    this.transform.addEventListener("objectChange", () => {
      this.transformChanged = true;
    });
    this.transform.addEventListener("mouseUp", () => {
      const pre = this.pendingTransform;
      this.pendingTransform = null;
      if (!pre || !this.transformChanged) return;
      const mode = this.transform.mode as TransformMode;
      const label =
        mode === "rotate"
          ? "Rotar pieza"
          : mode === "scale"
            ? "Escalar pieza"
            : "Mover pieza";
      history.pushSnapshot(pre, label);
      this.events.onStatus(label);
    });
    // Desde three r169 TransformControls ya no es un Object3D: a la escena
    // se añade su helper (gizmo/planos), no el control.
    this.scene.add(this.transform.getHelper());

    // Raycaster compartido (Fase 2 lo reutiliza para pincel/región/lazo).
    this.raycaster.params.Line = { threshold: 0.5 } as never;

    window.addEventListener("resize", this.handleResize);
    this.animate();
  }

  private handleResize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  /** Reajusta el renderer al tamaño actual (p. ej. tras redimensionar el panel). */
  resize() {
    this.handleResize();
  }

  private animate = () => {
    requestAnimationFrame(this.animate);
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
  };

  setTransformMode(mode: TransformMode) {
    this.transformMode = mode;
    const active = this.activePieceId ? this.getActiveMesh() : null;
    if (!mode || !active) {
      this.transform.detach();
      return;
    }
    this.transform.attach(active);
    this.transform.setMode(mode);
  }

  getActiveMesh(): THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  > | null {
    const p =
      this.pieces.find((p) => p.id === this.activePieceId) ?? this.pieces[0];
    return p?.mesh ?? null;
  }

  setActivePiece(id: string | null) {
    this.activePieceId = id;
    const mesh = id ? this.getActiveMesh() : null;
    if (mesh)
      this.selection.ensure(
        mesh as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
      );
    this.setTransformMode(this.transformMode);
  }

  /** Radio del pincel en unidades de mundo, escalado al tamaño del modelo. */
  brushRadiusWorld(size01: number): number {
    const mesh = this.getActiveMesh();
    if (!mesh) return 1;
    const geo = mesh.geometry as THREE.BufferGeometry;
    geo.computeBoundingSphere();
    const r = geo.boundingSphere?.radius ?? 10;
    return Math.max(0.05, size01 * r * 1.2);
  }

  async loadSTLBuffer(buffer: ArrayBuffer, fileName: string): Promise<Piece> {
    // `STLLoader.parse` lanza `RangeError` con buffers truncados o basura
    // (lee el nº de caras del offset 80 sin validar): se traduce a un error
    // con mensaje útil en vez de dejar una promesa rechazada sin explicar.
    let raw: THREE.BufferGeometry;
    try {
      raw = this.loader.parse(buffer);
    } catch {
      throw new Error(`STL inválido o corrupto: ${fileName}.`);
    }
    if ((raw.attributes.position?.count ?? 0) === 0) {
      raw.dispose();
      throw new Error(`STL sin geometría: ${fileName}.`);
    }
    // Soldar vértices duplicados: imprescindible para adyacencia (Fase 2) y
    // para booleanos manifold estancos (Fase 3+). `weldGeometry` borra
    // normal/uv antes de fusionar porque `mergeVertices` solo une vértices
    // cuyos atributos coincidan, y el STL viene con normal y uv por cara.
    const geometry = weldGeometry(raw);
    raw.dispose();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    pieceCounter += 1;
    const color = PALETTE[(pieceCounter - 1) % PALETTE.length];
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      metalness: 0.08,
      roughness: 0.55,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = fileName;

    // Centrar modelo en origen para facilitar inspección y corte.
    const center = new THREE.Vector3();
    geometry.boundingBox?.getCenter(center);
    geometry.translate(-center.x, -center.y, -center.z);

    const piece: Piece = {
      id: `pieza-${pieceCounter}`,
      name: fileName,
      mesh,
      color,
    };
    this.scene.add(mesh);
    this.pieces.push(piece);
    this.setActivePiece(piece.id);

    this.fitCameraToObject(mesh);
    this.events.onPiecesChanged();
    const tris = triangleCount(geometry);
    this.events.onStatus(
      `${fileName}: ${tris.toLocaleString("es")} triángulos`,
    );
    return piece;
  }

  async loadSTLFile(file: File): Promise<Piece | null> {
    if (!/\.stl$/i.test(file.name)) {
      this.events.onStatus("Solo se admiten archivos .stl, .3mf y .obj");
      return null;
    }
    try {
      checkUploadSize(file.size, file.name);
    } catch (err) {
      this.events.onStatus(err instanceof Error ? err.message : String(err));
      return null;
    }
    const buffer = await file.arrayBuffer();
    return this.loadSTLBuffer(buffer, file.name);
  }

  /** Despacha por extensión: .stl → una pieza; .3mf → una pieza por objeto; .obj → una pieza por malla. */
  async loadModelFile(file: File): Promise<Piece[]> {
    // Tope ANTES de leer: un archivo gigante colgaría la pestaña al
    // volcarlo a memoria (`arrayBuffer`/`text`) o al descomprimirlo.
    checkUploadSize(file.size, file.name);
    if (/\.stl$/i.test(file.name)) {
      const p = await this.loadSTLBuffer(await file.arrayBuffer(), file.name);
      return [p];
    }
    if (/\.3mf$/i.test(file.name)) {
      return this.load3MFBuffer(await file.arrayBuffer(), file.name);
    }
    if (/\.obj$/i.test(file.name)) {
      return this.loadOBJBuffer(await file.text(), file.name);
    }
    this.events.onStatus("Solo se admiten archivos .stl, .3mf y .obj");
    return [];
  }

  /** Carga un 3MF: cada objeto del plato se convierte en una pieza centrada. */
  async load3MFBuffer(buffer: ArrayBuffer, fileName: string): Promise<Piece[]> {
    const base = fileName.replace(/\.3mf$/i, "");
    let meshes;
    try {
      meshes = parse3MF(buffer, base);
    } catch (err) {
      this.events.onStatus(
        `3MF inválido: ${err instanceof Error ? err.message : err}`,
      );
      return [];
    }
    // Un item del build puede expandirse en muchas piezas (componentes
    // anidados): el tope del parser cubre items, este cubre piezas finales.
    if (meshes.length > MAX_PIECES_PER_FILE) {
      this.events.onStatus(
        `3MF con demasiadas piezas (${meshes.length}, máximo ${MAX_PIECES_PER_FILE}).`,
      );
      return [];
    }
    const created: Piece[] = [];
    for (const m of meshes) {
      if (m.index.length / 3 > MAX_TRIS_PER_PIECE) {
        throw new Error(
          `${fileName}: una pieza supera el máximo de ${MAX_TRIS_PER_PIECE.toLocaleString("es")} triángulos.`,
        );
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(m.positions, 3),
      );
      geometry.setIndex(new THREE.BufferAttribute(m.index, 1));
      // Soldadura posicional como en STL (vértices duplicados entre caras).
      const welded = weldGeometry(geometry);
      geometry.dispose();
      // El id/color los asigna addGeometry (incremento único del contador).
      const color = PALETTE[pieceCounter % PALETTE.length];
      created.push(
        await this.addGeometry(welded, m.name, color, { center: true }),
      );
    }
    const totalTris = created.reduce(
      (n, p) => n + triangleCount(p.mesh.geometry),
      0,
    );
    this.events.onStatus(
      `${fileName}: ${created.length} pieza(s), ${totalTris.toLocaleString("es")} triángulos`,
    );
    return created;
  }

  /**
   * Carga un OBJ (texto): cada malla del grupo se convierte en una pieza
   * centrada. Los materiales (.mtl) y texturas se ignoran (MVP, como en 3MF):
   * para impresión 3D solo importa la geometría, que se suelda igual que STL.
   */
  async loadOBJBuffer(text: string, fileName: string): Promise<Piece[]> {
    const base = fileName.replace(/\.obj$/i, "");
    let group: THREE.Group;
    try {
      group = new OBJLoader().parse(text);
    } catch (err) {
      this.events.onStatus(
        `OBJ inválido: ${err instanceof Error ? err.message : err}`,
      );
      return [];
    }
    group.updateMatrixWorld(true);
    const baked: Array<{ geometry: THREE.BufferGeometry; name: string }> = [];
    group.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh<THREE.BufferGeometry>;
      const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      // OBJLoader triangula (quads/ngons → tris) pero devuelve sopa no
      // indexada con normal/uv por cara: soldadura posicional obligatoria.
      const welded = weldGeometry(geo);
      geo.dispose();
      const posCount = welded.attributes.position?.count ?? 0;
      if (posCount < 9) {
        welded.dispose();
        return;
      }
      baked.push({ geometry: welded, name: mesh.name || base });
    });
    if (baked.length === 0) {
      this.events.onStatus("OBJ sin geometría válida.");
      return [];
    }
    if (baked.length > MAX_PIECES_PER_FILE) {
      for (const b of baked) b.geometry.dispose();
      this.events.onStatus(
        `OBJ con demasiadas piezas (${baked.length}, máximo ${MAX_PIECES_PER_FILE}).`,
      );
      return [];
    }
    // Un solo objeto → una pieza con el nombre del archivo; varios →
    // una pieza por malla (igual que 3MF: una pieza por objeto).
    let geomsToAdd: Array<{ geometry: THREE.BufferGeometry; name: string }>;
    if (baked.length === 1) {
      geomsToAdd = [{ geometry: baked[0].geometry, name: fileName }];
    } else {
      geomsToAdd = baked.map((b, i) => ({
        geometry: b.geometry,
        name:
          b.name && b.name !== base
            ? `${base} · ${b.name}`
            : `${base} · parte ${i + 1}`,
      }));
    }
    const created: Piece[] = [];
    for (const g of geomsToAdd) {
      // El id/color los asigna addGeometry (incremento único del contador).
      const color = PALETTE[pieceCounter % PALETTE.length];
      created.push(
        await this.addGeometry(g.geometry, g.name, color, { center: true }),
      );
    }
    const totalTris = created.reduce(
      (n, p) => n + triangleCount(p.mesh.geometry),
      0,
    );
    this.fitCameraToObject(created[created.length - 1].mesh);
    this.events.onStatus(
      `${fileName}: ${created.length} pieza(s), ${totalTris.toLocaleString("es")} triángulos (materiales .mtl ignorados)`,
    );
    return created;
  }

  /** Añade una geometría ya procesada (p. ej. salida de Manifold) como pieza. */
  async addGeometry(
    geometry: THREE.BufferGeometry,
    name: string,
    color: string,
    opts: { fitCamera?: boolean; center?: boolean } = {},
  ): Promise<Piece> {
    if (opts.center) {
      geometry.computeBoundingBox();
      const c = new THREE.Vector3();
      geometry.boundingBox?.getCenter(c);
      geometry.translate(-c.x, -c.y, -c.z);
    }
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    pieceCounter += 1;
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      metalness: 0.08,
      roughness: 0.55,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    const piece: Piece = { id: `pieza-${pieceCounter}`, name, mesh, color };
    this.scene.add(mesh);
    this.pieces.push(piece);
    this.setActivePiece(piece.id);
    if (opts.fitCamera) this.fitCameraToObject(mesh);
    this.events.onPiecesChanged();
    return piece;
  }

  fitCameraToObject(obj: THREE.Object3D) {
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3()).length();
    const center = box.getCenter(new THREE.Vector3());
    const dist = Math.max(size * 1.1, 40);
    const dir = new THREE.Vector3(1, 0.75, 1.2).normalize();
    this.camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
    this.orbit.target.copy(center);
    this.orbit.update();
  }

  /** Toma posesión de la geometría del preview y libera la anterior. */
  showExtractionPreview(caps: THREE.BufferGeometry | null) {
    if (this.extractionPreview) {
      this.scene.remove(this.extractionPreview);
      this.extractionPreview.geometry.dispose();
      this.extractionPreview.material.dispose();
      this.extractionPreview = null;
    }
    if (!caps) return;
    if (!caps.index?.count) {
      caps.dispose();
      return;
    }
    const preview = new THREE.Mesh(
      caps,
      new THREE.MeshBasicMaterial({
        color: 0xffc857,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        wireframe: true,
      }),
    );
    preview.raycast = () => {};
    this.extractionPreview = preview;
    this.scene.add(preview);
  }

  /**
   * Muestra (o esconde) el plano por el que se partiría la pieza.
   *
   * No hace ningún booleano: solo coloca un disco en el plano ajustado a la
   * región. Es lo que permite previsualizar el corte a 60 fps cuando el CSG
   * real tarda segundos (medido: 1,3-3,9 s en un modelo de 300 000 caras).
   */
  showCutPlane(plane: CutPlane | null, extent: number) {
    if (!plane) {
      this.cutPlane.visible = false;
      this.cutPlaneEdge.visible = false;
      return;
    }
    // `PlaneGeometry` está en el plano XY con normal +Z, así que hay que
    // orientarla a la normal ajustada con `quaternion.setFromUnitVectors`.
    const q = this.cutPlane.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      plane.normal,
    );
    this.cutPlane.position.copy(plane.centroid);
    this.cutPlane.scale.setScalar(Math.max(1, extent));
    this.cutPlane.visible = true;
    this.cutPlaneEdge.position.copy(this.cutPlane.position);
    this.cutPlaneEdge.quaternion.copy(q);
    this.cutPlaneEdge.scale.setScalar(Math.max(1, extent));
    this.cutPlaneEdge.visible = true;
  }

  /** Encuadra el conjunto de todas las piezas («Ensamblaje»). */
  frameAll() {
    if (this.pieces.length === 0) return;
    const box = new THREE.Box3();
    for (const p of this.pieces) {
      if (!p.mesh.visible) continue;
      p.mesh.updateMatrixWorld(true);
      box.expandByObject(p.mesh);
    }
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3()).length();
    const center = box.getCenter(new THREE.Vector3());
    const dist = Math.max(size * 1.1, 40);
    const dir = new THREE.Vector3(1, 0.75, 1.2).normalize();
    this.camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
    this.orbit.target.copy(center);
    this.orbit.update();
  }

  centerPivot() {
    const mesh = this.getActiveMesh();
    if (!mesh) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    geo.computeBoundingBox();
    const c = new THREE.Vector3();
    geo.boundingBox?.getCenter(c);
    geo.translate(-c.x, -c.y, -c.z);
    this.events.onStatus("Pívot centrado");
  }

  setPieceVisible(id: string, visible: boolean) {
    const p = this.pieces.find((p) => p.id === id);
    if (p) p.mesh.visible = visible;
  }

  setPieceColor(id: string, color: string) {
    const p = this.pieces.find((p) => p.id === id);
    if (p) {
      p.color = color;
      (p.mesh.material as THREE.MeshStandardMaterial).color.set(color);
    }
  }

  removePiece(id: string) {
    const idx = this.pieces.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const [p] = this.pieces.splice(idx, 1);
    this.selection.forget(p.mesh);
    if (this.transform.object === p.mesh) this.transform.detach();
    this.scene.remove(p.mesh);
    p.mesh.geometry.dispose();
    (p.mesh.material as THREE.Material).dispose();
    if (this.activePieceId === id)
      this.setActivePiece(this.pieces[0]?.id ?? null);
    this.events.onPiecesChanged();
  }

  clear() {
    for (const p of [...this.pieces]) this.removePiece(p.id);
    // Reiniciar la numeración con la escena vacía: los ids restaurados por
    // Deshacer/Rehacer vuelven a subir el contador (restoreSnapshot).
    pieceCounter = 0;
  }

  /** Instantánea para Deshacer/Rehacer (incluye la selección de cada pieza). */
  takeSnapshot(): SceneSnapshot {
    return this.pieces.map((p) =>
      snapshotPiece(
        p.id,
        p.name,
        p.color,
        p.mesh,
        this.selection.selectedFaces(p.mesh),
      ),
    );
  }

  restoreSnapshot(snap: SceneSnapshot) {
    this.transform.detach();
    for (const p of this.pieces) {
      this.selection.forget(p.mesh);
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
    }
    this.pieces = [];
    for (const s of snap) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(s.positions), 3),
      );
      if (s.index)
        geometry.setIndex(
          new THREE.BufferAttribute(new Uint32Array(s.index), 1),
        );
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(s.color),
        metalness: 0.08,
        roughness: 0.55,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = s.name;
      mesh.visible = s.visible;
      mesh.position.fromArray(s.position);
      mesh.quaternion.fromArray(s.quaternion);
      mesh.scale.fromArray(s.scale);
      // Mantener el contador de IDs por encima de los restaurados.
      const n = parseInt(s.id.replace("pieza-", ""), 10);
      if (!Number.isNaN(n) && n >= pieceCounter) pieceCounter = n;
      this.scene.add(mesh);
      this.pieces.push({ id: s.id, name: s.name, mesh, color: s.color });
      this.selection.ensure(mesh);
      this.selection.restore(mesh, s.selected ?? []);
    }
    if (!this.pieces.some((p) => p.id === this.activePieceId)) {
      this.activePieceId = this.pieces[0]?.id ?? null;
    }
    this.setActivePiece(this.activePieceId);
    this.events.onPiecesChanged();
  }

  /** NDC (-1..1) desde un evento de puntero sobre el canvas. */
  ndcFromEvent(e: PointerEvent): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  dispose() {
    this.showExtractionPreview(null);
    window.removeEventListener("resize", this.handleResize);
    this.transform.detach();
    this.scene.remove(this.transform.getHelper());
    this.transform.dispose();
    this.orbit.dispose();
    this.cutPlane.geometry.dispose();
    (this.cutPlane.material as THREE.Material).dispose();
    this.cutPlaneEdge.geometry.dispose();
    (this.cutPlaneEdge.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

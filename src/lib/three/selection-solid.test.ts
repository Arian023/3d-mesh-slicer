import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { closeSelectedSurface } from "./selection-solid.js";
import { weldGeometry } from "./weld.js";

function openBox() {
  const geo = weldGeometry(new THREE.BoxGeometry(20, 20, 20));
  const pos = geo.attributes.position;
  const index = geo.index!;
  const faces = new Set<number>();
  for (let f = 0; f < index.count / 3; f++) {
    if (![0, 1, 2].every((k) => pos.getZ(index.getX(f * 3 + k)) === 10))
      faces.add(f);
  }
  return { geo, faces };
}

describe("closeSelectedSurface", () => {
  it("conserva las caras pintadas y agrega solo la tapa faltante", () => {
    const { geo, faces } = openBox();
    const closed = closeSelectedSurface(geo, faces, new THREE.Matrix4());
    expect(closed.volume).toBeCloseTo(8000, 6);
    expect(closed.area).toBeCloseTo(2000, 6);
    expect(closed.capFaces.length).toBe(1);
    expect(closed.caps.index!.count).toBe(6);
    expect(closed.geometry.index!.count).toBe(36);
    // Toda arista debe tener dos caras y recorrerse una vez en cada sentido.
    const edges = new Map<string, number>();
    const index = closed.geometry.index!;
    for (let i = 0; i < index.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        const u = index.getX(i + k),
          v = index.getX(i + ((k + 1) % 3));
        const key = `${Math.min(u, v)}_${Math.max(u, v)}`;
        edges.set(key, (edges.get(key) ?? 0) + (u < v ? 1 : -1));
      }
    }
    expect([...edges.values()].every((n) => n === 0)).toBe(true);
  });

  it("aplica escala no uniforme y traslación sin cambiar el cierre", () => {
    const { geo, faces } = openBox();
    const matrix = new THREE.Matrix4()
      .makeScale(2, 0.5, 3)
      .setPosition(10000, -5000, 3000);
    const closed = closeSelectedSurface(geo, faces, matrix);
    expect(closed.volume).toBeCloseTo(24000, 5);
    expect(closed.capFaces.length).toBe(1);
  });

  it("rechaza una piel plana en vez de fabricar una pieza o lanzar una proyección", () => {
    const geo = weldGeometry(new THREE.PlaneGeometry(20, 20));
    expect(() =>
      closeSelectedSurface(geo, new Set([0, 1]), new THREE.Matrix4()),
    ).toThrow(/no encierra una pieza/i);
  });

  it("rechaza bordes que se tocan solo en un vértice", () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 1, 0, -1, 1],
        3,
      ),
    );
    geo.setIndex([0, 1, 2, 0, 3, 4]);
    expect(() =>
      closeSelectedSurface(geo, new Set([0, 1]), new THREE.Matrix4()),
    ).toThrow(/limpia o rellena/i);
  });
});

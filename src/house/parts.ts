// Turning lists of points and spots into three.js shapes, for whoever draws a house.
import * as THREE from 'three';
import { nines, outOf } from './shape.ts';

export type Keep = <T extends { dispose(): void }>(t: T) => T;

export function flat(positions: number[], uvs?: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

export type Triple = readonly [number, number, number];

export interface Part {
  at: Triple;
  size: Triple;
  turn?: number;
  tip?: number;
  /** its right end up, on the wall it is turned to */
  lean?: number;
}

/** One shape many times over, drawn at once. */
export function many(
  parent: THREE.Object3D, keep: Keep, geom: THREE.BufferGeometry, mat: THREE.Material, parts: readonly Part[], shadow = false,
): THREE.InstancedMesh | null {
  if (parts.length === 0) return null;
  const mesh = keep(new THREE.InstancedMesh(geom, mat, parts.length));
  const o = new THREE.Object3D();
  o.rotation.order = 'YXZ';
  parts.forEach((part, i) => {
    o.position.set(...part.at);
    o.rotation.set(part.tip ?? 0, part.turn ?? 0, part.lean ?? 0);
    o.scale.set(...part.size);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
  });
  mesh.castShadow = mesh.receiveShadow = shadow;
  parent.add(mesh);
  return mesh;
}

/** Walls with their finish running level around the house. */
export function wallGeometry(walls: number[], [across, up]: readonly [number, number]): THREE.BufferGeometry {
  const uvs: number[] = [];
  for (const t of nines(walls)) {
    const [nx, nz] = outOf(t) ?? [0, 1];
    for (const k of [0, 3, 6] as const) uvs.push((t[k] * nz - (t[k + 2] ?? 0) * nx) / across, (t[k + 1] ?? 0) / up);
  }
  return flat(walls, uvs);
}

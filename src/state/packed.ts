import type { TileBuilding } from './types.ts';

/** The triangles of a building in the order that `n` counts them, as `pack` in scripts/geo3d_tiles.py writes them. */
const PARTS = ['walls', 'sokkel', 'roofs', 'fascia'] as const;

/** A building in a `v2/` tile: each corner once, and the triangles by the corners' numbers. */
export interface PackedBuilding extends Omit<TileBuilding, (typeof PARTS)[number] | 'wallAo' | 'footprint'> {
  /** how many points each of PARTS has */
  n: number[];
  /** the corners in whole centimetres, as steps from the one before */
  p: number[];
  /** for each point 0 for the next new corner, else how many corners back it is */
  i: number[];
}

/** The building with the very numbers it has in a `v1/` tile, but for the shade of its walls and its outline on the ground, which are left out. */
export function unpack({ n, p, i, ...plain }: PackedBuilding): TileBuilding {
  const corners: [number, number, number][] = [];
  let [x, y, z] = [0, 0, 0];
  for (let at = 0; at < p.length; at += 3) {
    x += p[at] ?? 0;
    y += p[at + 1] ?? 0;
    z += p[at + 2] ?? 0;
    corners.push([x / 100, y / 100, z / 100]);
  }
  let seen = 0;
  let from = 0;
  const parts = { walls: [] as number[], sokkel: [] as number[], roofs: [] as number[], fascia: [] as number[] };
  PARTS.forEach((part, k) => {
    const to = from + (n[k] ?? 0);
    for (; from < to; from++) {
      const back = i[from] ?? 0;
      const corner = corners[back === 0 ? seen++ : seen - back];
      if (corner) parts[part].push(...corner);
    }
  });
  return { ...plain, ...parts, wallAo: [], footprint: [] };
}

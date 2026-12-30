import { describe, expect, it } from 'vitest';
import { mended } from '../src/house/roof.ts';
import { nines } from '../src/house/shape.ts';
import { house } from '../src/house/fixture.ts';

type P = [number, number, number];

/** The edge strips that scripts/geo3d_tiles.py draws round each face: its underside, then two triangles per edge. */
function fascia(rings: P[][]): number[] {
  return rings.flatMap((ring) => {
    const low = (p: P): P => [p[0], p[1] - 0.18, p[2]];
    const under = ring.slice(2).flatMap((p, i) => [...low(ring[0]!), ...low(p), ...low(ring[i + 1]!)]);
    return [...under, ...ring.flatMap((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      return [...p, ...low(p), ...low(q), ...p, ...low(q), ...q];
    })];
  });
}
/** A face as the tiles give it: lifted along the way it looks. */
const lifted = (n: P, ring: P[]): P[] => {
  const k = 0.08 / Math.hypot(...n);
  return ring.map((p) => [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k]);
};
const tops = (...points: P[]) => points.flatMap((p, i) => [...p, ...points[(i + 1) % points.length]!, p[0], 0, p[2]]);
const spanOf = (a: readonly number[], k: 0 | 1 | 2) => {
  const v = a.filter((_, i) => i % 3 === k);
  return [Math.min(...v), Math.max(...v)] as const;
};

describe('the state\'s roof drawn again', () => {
  // 12 x 8 m, 3 m to the eaves, the ridge 7 m high along x; 45 degrees
  const south: P = [0, 1, 1];
  const north: P = [0, 1, -1];
  const corners = tops([-6, 3, 4], [6, 3, 4], [6, 7, 0], [6, 3, -4], [-6, 3, -4], [-6, 7, 0]);

  it('keeps a gable: one ridge, eaves over the walls and the walls where they were', () => {
    // with eaves of 0.4 m in the slope, as the tiles have them
    const e = 0.4 * Math.SQRT1_2;
    const b = house({ walls: corners, fascia: fascia([
      lifted(south, [[-6.4, 3 - e, 4 + e], [6.4, 3 - e, 4 + e], [6.4, 7, 0], [-6.4, 7, 0]]),
      lifted(north, [[6.4, 3 - e, -4 - e], [-6.4, 3 - e, -4 - e], [-6.4, 7, 0], [6.4, 7, 0]]),
    ]) });
    const m = mended(b);
    expect(m).not.toBe(b);
    expect(spanOf(m.walls, 0)).toEqual([-6, 6]);
    expect(spanOf(m.walls, 2)).toEqual([-4, 4]);
    expect(spanOf(m.walls, 1)).toEqual([0, 7]);
    expect(spanOf(m.roofs, 0)[1]).toBeCloseTo(6.4);
    expect(spanOf(m.roofs, 2)[1]).toBeCloseTo(4 + e);
    // every face looks up, which its shadow goes by
    for (const t of nines(m.roofs)) expect((t[5] - t[2]) * (t[6] - t[0]) - (t[3] - t[0]) * (t[8] - t[2])).toBeGreaterThan(0);
    // the ridge is one line, with no strip along it
    expect(nines(m.fascia).filter((t) => [t[1], t[4], t[7]].every((y) => y > 6.8))).toHaveLength(0);
    expect(m.wallAo).toHaveLength(m.walls.length / 3);
  });

  it('joins a hip that was cut beside its line', () => {
    // the hip x + y = 9 meets the slopes where |z| = x - 2, but was cut at |z| = 0.8 (x - 2)
    const [hip, over] = [3.2, 7 - 3.2];
    const cut = [
      lifted(south, [[-6, 3, 4], [6, 3, 4], [6, over, hip], [2, 7, 0], [-6, 7, 0]]),
      lifted(north, [[-6, 7, 0], [2, 7, 0], [6, over, -hip], [6, 3, -4], [-6, 3, -4]]),
      lifted([1, 1, 0], [[2, 7, 0], [6, 3, hip], [6, 3, -hip]]),
    ];
    const walls = tops([-6, 3, 4], [6, 3, 4], [6, over, hip], [6, 3, hip], [6, 3, -hip], [6, over, -hip], [6, 3, -4], [-6, 3, -4], [-6, 7, 0]);
    const m = mended(house({ walls, fascia: fascia(cut) }));
    // no wall is left over the eaves at the hip's end
    const high = nines(m.walls).filter((t) => [t[0], t[3], t[6]].every((x) => x > 5)).flatMap((t) => [t[1], t[4], t[7]]);
    expect(Math.max(...high)).toBeLessThan(3.05);
  });

  const flat = (y: number, ...ring: [number, number][]): P[] => ring.map(([x, z]) => [x, y + 0.12, z]);
  const wallAt = (m: { walls: number[] }, on: (t: readonly number[]) => boolean) =>
    nines(m.walls).filter(on).reduce((sum, t) => sum + Math.hypot((t[4] - t[1]) * (t[8] - t[2]) - (t[5] - t[2]) * (t[7] - t[1]), (t[5] - t[2]) * (t[6] - t[0]) - (t[3] - t[0]) * (t[8] - t[2]), (t[3] - t[0]) * (t[7] - t[1]) - (t[4] - t[1]) * (t[6] - t[0])) / 2, 0);

  it('lets a wall down to the ground beside a lower roof that stands against a part of it', () => {
    const m = mended(house({ walls: tops([-6, 6, 4], [6, 6, 4], [6, 6, -4], [-6, 6, -4]), fascia: fascia([
      flat(6, [-6, 4], [6, 4], [6, -4], [-6, -4]), flat(3, [-2, 3.5], [2, 3.5], [2, 7], [-2, 7]),
    ]) }));
    expect(wallAt(m, (t) => t[2] === 4 && t[5] === 4 && t[8] === 4)).toBeCloseTo(12 * 6 - 4 * 3);
  });

  it('closes both sides where two lean-tos cross', () => {
    const m = mended(house({ walls: tops([-4, 3, 4], [4, 3, 4]), fascia: fascia([
      lifted([0, 4, -1], [[-4, 3, -4], [-4, 5, 4], [0, 5, 4], [0, 3, -4]]), lifted([0, 4, 1], [[0, 5, -4], [0, 3, 4], [4, 3, 4], [4, 5, -4]]),
    ]) }));
    expect(wallAt(m, (t) => t[0] === 0 && t[3] === 0 && t[6] === 0)).toBeCloseTo(2 * (4 * 2) / 2);
  });

  it('keeps a sharp corner of the house, and does without a face too narrow to see', () => {
    const sharp = mended(house({ walls: tops([5, 3, 4], [4.2, 3, 4]), fascia: fascia([flat(3, [-5, -4], [5, -4], [5, 4], [6.4, 4.5], [4.2, 4], [-5, 4])]) }));
    expect(spanOf(sharp.walls, 0)[1]).toBeCloseTo(6.4);
    const b = house({ walls: tops([5, 3, 4]), fascia: fascia([flat(3, [-6, -4], [6, -4], [6, 4], [-6, 4]), flat(3, [6, 0], [6.1, 0], [6.1, 2], [6, 2])]) });
    expect(mended(b)).not.toBe(b);
  });

  it('leaves alone what it cannot read', () => {
    const b = house();
    expect(mended(b)).toBe(b);
  });
});

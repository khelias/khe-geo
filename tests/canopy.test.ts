import { describe, expect, it } from 'vitest';
import { doorUnder, lowParts, openBySize, openUp, partAt } from '../src/house/canopy.ts';
import { frontDoor, NO_CHANGES, USUAL, wallsOf, windowsOf } from '../src/house/shape.ts';
import { house, withLowRoof } from '../src/house/fixture.ts';

const b = withLowRoof();
const low = lowParts(b);
/** How much wall looks that way at that distance from the middle, square metres. */
const wallAt = (walls: readonly number[], nx: number, off: number) => {
  let sum = 0;
  for (let i = 0; i < walls.length; i += 9) {
    const [ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, cx = 0, cy = 0, cz = 0] = walls.slice(i, i + 9);
    if ([ax, bx, cx].some((x) => Math.abs(x * nx - off) > 0.01)) continue;
    sum += Math.abs((by - ay) * (cz - az) - (bz - az) * (cy - ay)) / 2;
  }
  return sum;
};

describe('a part under a lower roof', () => {
  it('is found with its size, and a house of one roof has none', () => {
    expect(low.map((p) => Math.round(p.area))).toEqual([24]);
    expect(lowParts(house())).toEqual([]);
    expect(lowParts(house({ roofs: [] }))).toEqual([]);
  });

  it('is named by a touch on its walls, not by one on the house', () => {
    expect(partAt(low, { x: 10, z: 1 })).toBe(low[0]);
    expect(partAt(low, { x: 8, z: 4 })).toBe(low[0]);
    expect(partAt(low, { x: 0, z: 4 })).toBeNull();
  });

  it('opened loses its outer walls, gets posts and shows the wall behind it down to the ground', () => {
    const { building, posts, beams } = openUp(b, low);
    expect(wallAt(b.walls, 1, 10)).toBeCloseTo(16.2);
    expect(wallAt(building.walls, 1, 10)).toBeCloseTo(0);
    expect(wallAt(building.walls, 1, 6) - wallAt(b.walls, 1, 6)).toBeCloseTo(16.2);
    expect(building.roofs).toBe(b.roofs);
    // none where the roof rests on the house
    expect(posts.length).toBeGreaterThanOrEqual(3);
    for (const [x, y, z] of posts) {
      expect(x).toBeGreaterThan(6.3);
      expect(y).toBeCloseTo(2.7);
      expect(partAt(low, { x, z })).toBe(low[0]);
    }
    expect(beams.map((l) => Math.round(l.length)).sort()).toEqual([4, 4, 6]);
  });

  it('leaves the house as it is when nothing is opened', () => {
    expect(openUp(b, [])).toMatchObject({ building: b, posts: [], beams: [] });
  });

  it('leaves the windows of the walls that stay where they were', () => {
    const { building } = openUp(b, low);
    const [was, now] = [wallsOf(b), wallsOf(building)];
    const at = (w: { x: number; y: number; z: number; lit: boolean }) => [w.x, w.y, w.z].map((v) => v.toFixed(2)).join(' ') + String(w.lit);
    const closed = windowsOf(b, was, 2.9, []).filter((w) => w.nz === 1 && w.x < 5).map(at);
    expect(closed.length).toBeGreaterThan(2);
    expect(windowsOf(building, now, 2.9, [], USUAL, NO_CHANGES, was).filter((w) => w.nz === 1).map(at)).toEqual(closed);
  });

  it('has a place for the front door on the wall behind it', () => {
    const [part] = low;
    const door = part ? doorUnder(part) : null;
    expect(door).toMatchObject({ x: 6, nx: 1 });
    expect(frontDoor(wallsOf(openUp(b, low).building), door, 0, 1)).toMatchObject({ nx: 1 });
  });
});

/** Walls and a flat roof between those x, 8 m deep and `top` high; its left and right walls stand on `left` and `right`. */
const box = (from: number, to: number, top: number, left: number | null, right: number | null) => {
  const wall = (a: number[], c: number[], foot: number) => {
    const [p, q, r, s] = [[a[0], foot, a[1]], [c[0], foot, c[1]], [c[0], top, c[1]], [a[0], top, a[1]]] as number[][];
    return [p, q, r, p, r, s].flat().map(Number);
  };
  return {
    walls: [
      ...wall([from, 4], [to, 4], 0), ...wall([to, -4], [from, -4], 0),
      ...(right === null ? [] : wall([to, 4], [to, -4], right)), ...(left === null ? [] : wall([from, -4], [from, 4], left)),
    ],
    roofs: [[from, top, 4], [to, top, 4], [to, top, -4], [from, top, 4], [to, top, -4], [from, top, -4]].flat(),
  };
};
const together = (...some: ReturnType<typeof box>[]) => house({ walls: some.flatMap((s) => s.walls), roofs: some.flatMap((s) => s.roofs) });

describe('a lower roof only a little under the house\'s', () => {
  const flat = together(box(-4, 4, 3.1, 0, 2.7), box(4, 8, 2.7, null, 0));

  it('is found, and the house itself is not', () => {
    expect(lowParts(flat).map((p) => Math.round(p.area))).toEqual([32]);
  });

  it('opens on three sides, and the house keeps its wall', () => {
    const { building, beams, posts } = openUp(flat, lowParts(flat));
    expect(beams).toHaveLength(3);
    expect(posts.every(([x]) => x > 4.2)).toBe(true);
    expect(wallAt(building.walls, 1, 4)).toBeCloseTo(8 * 3.1);
  });
});

describe('a small gable roof', () => {
  // a porch before the front, its ridge going out from the house; the roofs lie a little over the walls, as in the state's shapes
  const lift = (tris: number[]) => tris.map((v, i) => (i % 3 === 1 ? v + 0.1 : v));
  const porch = {
    walls: [
      -1.5, 0, 6, 1.5, 0, 6, 1.5, 2.3, 6, -1.5, 0, 6, 1.5, 2.3, 6, -1.5, 2.3, 6, -1.5, 2.3, 6, 1.5, 2.3, 6, 0, 2.9, 6,
      1.5, 0, 6, 1.5, 0, 4, 1.5, 2.3, 4, 1.5, 0, 6, 1.5, 2.3, 4, 1.5, 2.3, 6,
      -1.5, 0, 4, -1.5, 0, 6, -1.5, 2.3, 6, -1.5, 0, 4, -1.5, 2.3, 6, -1.5, 2.3, 4,
    ],
    roofs: [
      1.5, 2.3, 6, 1.5, 2.3, 4, 0, 2.9, 4, 1.5, 2.3, 6, 0, 2.9, 4, 0, 2.9, 6,
      -1.5, 2.3, 4, -1.5, 2.3, 6, 0, 2.9, 6, -1.5, 2.3, 4, 0, 2.9, 6, 0, 2.9, 4,
    ],
  };
  const main = box(-6, 6, 3.4, 0, 0);
  // the front over the porch and beside it
  const front = [
    -6, 0, 4, -1.5, 0, 4, -1.5, 3.4, 4, -6, 0, 4, -1.5, 3.4, 4, -6, 3.4, 4, 1.5, 0, 4, 6, 0, 4, 6, 3.4, 4, 1.5, 0, 4, 6, 3.4, 4, 1.5, 3.4, 4,
    -1.5, 2.3, 4, 0, 2.9, 4, -1.5, 3.4, 4, 0, 2.9, 4, 1.5, 2.3, 4, 1.5, 3.4, 4, 0, 2.9, 4, 1.5, 3.4, 4, -1.5, 3.4, 4,
  ];
  const all = house({ walls: [...main.walls.slice(18), ...front, ...porch.walls], roofs: lift([...main.roofs, ...porch.roofs]) });

  it('loses its gable too, and its slopes and its foot get beams', () => {
    const parts = lowParts(all);
    expect(parts).toHaveLength(1);
    const { building, beams } = openUp(all, parts);
    expect(beams.filter((l) => l.nz > 0.9)).toHaveLength(3);
    const facing = wallsOf(building).filter((w) => w.nz > 0.99);
    expect(facing.map((w) => w.off)).toEqual([4]);
  });
});

describe('a carport against a gable, its roof hardly under the house\'s eaves', () => {
  it('leaves the whole gable standing behind it', () => {
    for (const step of [0.15, 0.2, 0.3, 0.6]) {
      const lift = (tris: number[]) => tris.map((v, i) => (i % 3 === 1 ? v + 0.1 : v));
      const top = 3.2 - step;
      const near = [6, top, 4, 6, top, -4, 6, 3.2, -4, 6, top, 4, 6, 3.2, -4, 6, 3.2, 4, 6, 3.2, 4, 6, 3.2, -4, 6, 6.2, 0];
      const car = box(6, 10, top, null, 0);
      const plain = house();
      const both = house({ walls: [...plain.walls.slice(0, 36), ...plain.walls.slice(63), ...near, ...car.walls], roofs: lift([...plain.roofs, ...car.roofs]) });
      const { building, beams } = openUp(both, lowParts(both));
      expect(beams, String(step)).toHaveLength(3);
      expect(wallAt(building.walls, 1, 6), String(step)).toBeCloseTo(8 * 3.2 + 12);
    }
  });
});

describe('two lower roofs side by side', () => {
  const row = together(box(-4, 4, 6, 0, 3.3), box(4, 8, 3.3, null, 2.5), box(8, 11, 2.5, null, 0));
  const parts = lowParts(row);
  const [high, far] = parts;
  if (!high || !far) throw new Error('no parts');

  it('both open have nothing between them', () => {
    expect(parts.map((p) => Math.round(p.area))).toEqual([32, 24]);
    expect(wallAt(openUp(row, parts).building.walls, 1, 8)).toBeCloseTo(0);
  });

  it('one open leaves the other closed all around', () => {
    expect(wallAt(openUp(row, [high], parts).building.walls, 1, 8)).toBeCloseTo(8 * 2.5);
    expect(wallAt(openUp(row, [far], parts).building.walls, 1, 8)).toBeCloseTo(8 * 3.3);
  });
});

describe('the register\'s sums', () => {
  // 96 m² of house and 24 m² under the lower roof
  const said = { base: 120, net: 80, floors: 1, cellars: null, year: 2008 };

  it('tell an open part of a newer house of one storey', () => {
    expect(openBySize(low, said)).toBe(low[0]);
  });

  it('leave it closed when the rooms are there too, or when they cannot tell', () => {
    for (const other of [{ net: 100 }, { net: 40 }, { net: null }, { base: null }, { floors: 2 }, { cellars: 1 }, { year: 1965 }, { year: null }]) {
      expect(openBySize(low, { ...said, ...other }), JSON.stringify(other)).toBeNull();
    }
    expect(openBySize([], said)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { house } from '../src/house/fixture.ts';
import { frontOf } from '../src/house/front.ts';
import { doorOfHome, frontOfRow, homeAt, homeDoors, homesIn, isRow, roomFor, rowOf } from '../src/house/row.ts';
import { doorAt, wallsOf, type DoorSpot } from '../src/house/shape.ts';
import { NOTHING_AROUND, type Around, type Line } from '../src/state/around.ts';
import type { TileBuilding } from '../src/state/types.ts';

const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
/** Walls 6 m high round a ground of corners x, z that go so that the walls look out. */
const round = (corners: readonly (readonly [number, number])[]) => corners.flatMap(([x1, z1], i) => {
  const [x2, z2] = corners[(i + 1) % corners.length] ?? [0, 0];
  return quad([x1, 0, z1], [x2, 0, z2], [x2, 6, z2], [x1, 6, z1]);
});
/** 30 m from west to east and 10 m deep. */
const long = house({ size: [30, 6, 10], walls: round([[-15, 5], [15, 5], [15, -5], [-15, -5]]) });
const walls = wallsOf(long);
const front = (x: number, z = 5, nz = 1): DoorSpot => {
  const door = doorAt(walls, { x, y: 0, z, nx: 0, nz });
  if (!door) throw new Error('no room');
  return door;
};
const row = (b: TileBuilding, side: 0 | 1 | 2 | 3, count: number) => rowOf(b, wallsOf(b), side, count);

describe('the homes of a row house', () => {
  it('get a door each, in the middle of their part, but the one that has the front door', () => {
    const five = row(long, 0, 5);
    expect(five).toMatchObject({ side: 0, from: -15, to: 15, count: 5 });
    if (!five) return;
    expect(homeAt(five, front(-7))).toBe(1);
    expect(homeDoors(walls, five, [front(-7)]).map((d) => [d.x, d.z])).toEqual([[-12, 5], [0, 5], [6, 5], [12, 5]]);
  });

  it('are counted from the left also on the other side', () => {
    const five = row(long, 2, 5);
    if (!five) throw new Error('no row');
    expect(homeAt(five, front(12, -5, -1))).toBe(0);
    expect(homeDoors(walls, five, [front(12, -5, -1)]).map((d) => [d.x, d.z])).toEqual([[6, -5], [0, -5], [-6, -5], [-12, -5]]);
  });

  it('stand along the long side when the last of them has its door in the gable', () => {
    const five = row(long, 1, 5);
    expect(five?.side).toBe(2);
    const gable = doorAt(walls, { x: 15, y: 0, z: 0, nx: 1, nz: 0 });
    if (!five || !gable) throw new Error('no row');
    expect(homeAt(five, gable)).toBe(0);
    expect(homeDoors(walls, five, [gable])).toHaveLength(4);
  });

  it('stay on the side to the left of that gable when they have been there', () => {
    const five = rowOf(long, walls, 1, 5, true);
    expect(five?.side).toBe(0);
    const gable = doorAt(walls, { x: 15, y: 0, z: 0, nx: 1, nz: 0 });
    if (!five || !gable) throw new Error('no row');
    expect(homeAt(five, gable)).toBe(4);
    expect(homeDoors(walls, five, [gable]).every((d) => d.z === 5)).toBe(true);
    // a front on the long side has them there, whatever is said
    expect(rowOf(long, walls, 0, 5, true)?.side).toBe(0);
  });

  it('have room by four metres each, and stay by three once they are there', () => {
    expect(row(long, 0, 10)?.count).toBe(10);
    // as many as fit, where a part of the house was opened and it is shorter
    expect(row(long, 0, 11)?.count).toBe(10);
    expect(rowOf(long, walls.map((w) => ({ ...w, from: 0, to: 5 })), 0, 3)).toBeNull();
    expect(row(long, 0, 1)).toBeNull();
    expect(roomFor(long, walls, 0)).toBe(7);
    expect(roomFor(long, [], 0)).toBe(0);
  });

  it('leave a door that a hand has put there where it is', () => {
    const five = row(long, 0, 5);
    if (!five) throw new Error('no row');
    const doors = homeDoors(walls, five, [front(-12), front(6)]);
    expect(doors).toHaveLength(4);
    expect(doors.every((d) => Math.abs(d.x - 6) > 1.8)).toBe(true);
    expect(doors.some((d) => homeAt(five, d) === 3)).toBe(true);
  });

  it('are wider doors where their kind is, as the front door', () => {
    const five = row(long, 0, 5);
    expect(five && homeDoors(walls, five, [front(0)], 1.6).map((d) => d.width)).toEqual([1.6, 1.6, 1.6, 1.6]);
  });

  it('have their door on the wall by their middle, not on a longer one at their edge, and in a porch first', () => {
    // two homes of 15 m: the left one's middle is on a part 5 m wide that stands back 2 m, between longer walls
    const niche = house({ size: [30, 6, 10], walls: round([[-15, 5], [-10, 5], [-10, 3], [-5, 3], [-5, 5], [15, 5], [15, -5], [-15, -5]]) });
    const two = row(niche, 0, 2);
    expect(two && doorOfHome(wallsOf(niche), two, 0)).toMatchObject({ x: -7.5, z: 3 });
    const porch = house({ size: [30, 6, 12], walls: round([[-15, 3], [-13, 3], [-13, 5], [-10, 5], [-10, 3], [15, 3], [15, -5], [-15, -5]]) });
    const same = row(porch, 0, 2);
    expect(same && doorOfHome(wallsOf(porch), same, 0)).toMatchObject({ x: -11.5, z: 5 });
  });

  it('have doors on every step of a row that is built in steps, and along the whole of an L', () => {
    const steps = house({ size: [30, 6, 14], walls: round([[-15, 3], [-5, 3], [-5, 5], [5, 5], [5, 7], [15, 7], [15, -5], [-15, -5]]) });
    const three = row(steps, 0, 3);
    expect(three && [0, 1, 2].map((home) => doorOfHome(wallsOf(steps), three, home)?.z)).toEqual([3, 5, 7]);
    const corner = house({ size: [30, 6, 20], walls: round([[-15, 0], [5, 0], [5, 10], [15, 10], [15, -10], [-15, -10]]) });
    const six = row(corner, 0, 6);
    expect(six && [0, 1, 2, 3, 4, 5].map((home) => doorOfHome(wallsOf(corner), six, home)?.z)).toEqual([0, 0, 0, 0, 10, 10]);
  });
});

describe('the front of a row house', () => {
  // metres from the middle of the made-up house, whose z looks south
  const line = (...points: (readonly [number, number])[]): Line => points.map(([x, y]) => [500250 + x, 6500250 + y] as const);
  const box = (x: number, y: number, w: number, h: number) => line([x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]);
  const south: Around = { ...NOTHING_AROUND, streets: [{ name: 'Kase tänav', lines: [line([-60, -20], [60, -20])] }] };

  it('has its door in the middle of a home, on the side that a house of one would have', () => {
    const whole = frontOf(long, south, 'Kase tn 1');
    const four = frontOfRow(long, south, 'Kase tn 1', 4);
    expect([whole?.side, four?.side, four?.bearing]).toEqual([0, 0, 180]);
    expect(Math.abs(four?.door.x ?? 0)).toBeCloseTo(3.75);
  });

  it('is on the likelier long side when a house of one would have it in the gable', () => {
    for (const [y, side] of [[-16, 0], [13, 2]] as const) {
      const east: Around = { ...NOTHING_AROUND, streets: [{ name: 'Kase tänav', lines: [line([25, -60], [25, 60])] }], paved: [box(16, -5, 6, 10), box(-15, y, 20, 3)] };
      expect(frontOf(long, east, 'Kase tn 1')?.side).toBe(1);
      expect(frontOfRow(long, east, 'Kase tn 1', 5)?.side).toBe(side);
    }
  });

  it('is nobody\'s where so many homes do not fit', () => {
    expect(frontOfRow(long, south, 'Kase tn 1', 9)).toBeNull();
  });
});

describe('how many homes the register counts', () => {
  const homes = (count: number) => ({ ehitiseOsad: { ehitiseOsa: Array.from({ length: count }, () => ({ liik: 'K' })) } });
  const record = (kaosKood: string, bodies: number[], ground: number[]) => ({ ehitis: {
    ehitiseAndmed: { kaosKood }, ehitiseKehand: { kehand: bodies.map(homes) },
    ehitiseKujud: { ruumikuju: ground.map((m2, i) => ({ kujuJnr: String(i + 1), pindala: String(m2) })) },
  } });

  it('is the dwellings of a row house, and nothing for a block or a house of one', () => {
    expect(homesIn(record('11221', [6], [430]), '120000001')).toBe(6);
    expect(homesIn(record('11222', [6], [430]), '120000001')).toBeNull();
    expect(homesIn(record('11101', [1], [100]), '120000001')).toBeNull();
    expect(homesIn(record('11221', [30], [900]), '120000001')).toBeNull();
    expect(homesIn(null)).toBeNull();
    expect(homesIn({})).toBeNull();
  });

  it('is nothing for a part that the record does not list', () => {
    expect(homesIn(record('11221', [6], [430]), '120000001-2')).toBeNull();
    expect(homesIn(record('11221', [6], [430]), '120000001-1')).toBe(6);
  });

  it('is a row house also where nobody has counted them', () => {
    expect(isRow(record('11221', [], []))).toBe(true);
    expect(isRow(record('11222', [6], [430]))).toBe(false);
    expect(isRow(null)).toBe(false);
  });

  it('leaves out rooms that nobody lives in, and reads one that is not in a list', () => {
    const { ehitis } = record('11212', [2], [200]);
    expect(homesIn({ ehitis: { ...ehitis, ehitiseKehand: { kehand: { ehitiseOsad: { ehitiseOsa: [{ liik: 'K' }, { liik: 'K' }, { liik: 'M' }] } } } } })).toBe(2);
    expect(homesIn({ ehitis: { ...ehitis, ehitiseKehand: { kehand: { ehitiseOsad: null } } } })).toBeNull();
    // nor does an empty one among them stand in the way
    expect(homesIn({ ehitis: { ...ehitis, ehitiseKehand: { kehand: [null, { ehitiseOsad: { ehitiseOsa: [null, { liik: 'K' }, { liik: 'K' }] } }] } } } as never)).toBe(2);
  });

  it('is shared by their ground where one record is two buildings, whatever it says of each', () => {
    const two = record('11221', [7, 5], [328, 415]);
    expect([homesIn(two, '120000001'), homesIn(two, '120000001-2'), homesIn(two, '120000001-3')]).toEqual([5, 7, null]);
  });
});

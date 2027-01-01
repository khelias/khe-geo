import { describe, expect, it } from 'vitest';
import { house, withLowRoof } from '../src/house/fixture.ts';
import { facadeOf, houseType, thresholdOf, type Facade } from '../src/house/facade.ts';
import { sideOfWall, type Side } from '../src/house/front.ts';
import { readHome, type Home } from '../src/house/register.ts';
import { setWindow, toggleWindow } from '../src/house/repair.ts';
import {
  arranged, doorAt, doorOn, NO_CHANGES, ordinary, same, USUAL, wallsOf, WINDOWS,
  type Changes, type DoorSpot, type Fittings, type OnWall, type Wall, type WindowSpot,
} from '../src/house/shape.ts';
import type { TileBuilding } from '../src/state/types.ts';

const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
/** A level roof over two storeys, 10 x 9 m, with walls as high as `top`. */
const box = (top = 6): TileBuilding => house({
  h: top + 0.4, size: [10, top + 0.4, 9],
  walls: [
    ...quad([-5, 0, 4.5], [5, 0, 4.5], [5, top, 4.5], [-5, top, 4.5]), ...quad([5, 0, -4.5], [-5, 0, -4.5], [-5, top, -4.5], [5, top, -4.5]),
    ...quad([5, 0, 4.5], [5, 0, -4.5], [5, top, -4.5], [5, top, 4.5]), ...quad([-5, 0, -4.5], [-5, 0, 4.5], [-5, top, 4.5], [-5, top, -4.5]),
  ],
  roofs: quad([-5, top + 0.2, 4.5], [5, top + 0.2, 4.5], [5, top + 0.2, -4.5], [-5, top + 0.2, -4.5]),
});
const home = (over: Partial<Home> = {}): Home => ({ year: 1938, floors: 1, rooms: 5, net: 110, attached: false, ...over });
const FRONT: Side = 0;
const made = (b: TileBuilding, over: Partial<Home> = {}, door: OnWall | null = null): Facade => {
  const f = facadeOf(b, FRONT, door, home(over));
  if (!f) throw new Error('no facade');
  return f;
};
const HOMES: [string, TileBuilding, Partial<Home>][] = [
  ['farm', house(), { year: 1930 }], ['villa', house(), { year: 1955 }], ['late', house(), { year: 1980 }], ['nordic', house(), { year: 2015 }],
  ['box', box(), { year: 1975, floors: 2 }], ['cube', box(), { year: 2018, floors: 2 }],
];
/** A door is found by its wall, so each house has one set of them. */
const sets = new Map<TileBuilding, Wall[]>();
const walls = (b: TileBuilding): Wall[] => {
  const known = sets.get(b) ?? wallsOf(b);
  sets.set(b, known);
  return known;
};
const kindOf = (w: WindowSpot) => w.own ?? USUAL;
const front = (b: TileBuilding): DoorSpot => {
  const door = doorOn(walls(b), [0, 1]);
  if (!door) throw new Error('no door');
  return door;
};
const drawn = (b: TileBuilding, f: Facade, doors: DoorSpot[], changes: Partial<Changes> = {}) => arranged(f, walls(b), doors, f.kind, { ...NO_CHANGES, ...changes });
const fittings = (b: TileBuilding, f: Facade, changes: Partial<Changes> = {}, doors = [front(b)]): Fittings =>
  ({ walls: walls(b), doors, windows: drawn(b, f, doors, changes), storey: f.storey, kind: f.kind, floor: f.floor, planned: f.windows });

describe.each(HOMES)('the facade of a house of the kind %s', (type, b, over) => {
  const f = made(b, over);

  it('is of that kind, and the same every time', () => {
    expect(f.type).toBe(type);
    expect(houseType(b, over.year ?? null)).toBe(type);
    expect(made(b, over)).toEqual(f);
  });

  it('has its windows whole on the walls and none on another', () => {
    const windows = drawn(b, f, [front(b)]);
    expect(windows.length).toBeGreaterThan(5);
    for (const w of windows) {
      const { width, height } = kindOf(w);
      const u = w.x * w.nz - w.z * w.nx;
      const wall = walls(b).find((o) => o.nx * w.nx + o.nz * w.nz > 0.99 && Math.abs(w.x * o.nx + w.z * o.nz - o.off) < 0.1);
      expect(wall && u - width / 2 > wall.from && u + width / 2 < wall.to && w.y - height / 2 >= 0 && w.y + height / 2 < wall.top).toBe(true);
      for (const o of windows) if (o !== w) expect(same(o, w, (width + kindOf(o).width) / 2, (height + kindOf(o).height) / 2)).toBe(false);
    }
  });

  it('has windows on every side, and fewer of them in a house of fewer rooms', () => {
    for (const side of [0, 1, 2, 3]) expect(f.windows.some((w) => sideOfWall(w) === side)).toBe(true);
    expect(made(b, { ...over, rooms: 2, net: 50 }).windows.length).toBeLessThan(made(b, { ...over, rooms: 8, net: 180 }).windows.length);
  });
});

describe('the kind of house', () => {
  it('is that of a level roof where there are two of them, one higher', () => {
    const level = (x0: number, x1: number, y: number) => quad([x0, y, 4.5], [x1, y, 4.5], [x1, y, -4.5], [x0, y, -4.5]);
    const two = { ...box(3), roofs: [...level(-5, 0, 3.2), ...level(0, 5, 4.9)] };
    expect(houseType(two, 2020)).toBe('cube');
    expect(houseType(house(), 2020)).toBe('nordic');
  });
});

describe('what has no facade', () => {
  it('is a row house, a block of flats, an outbuilding and a large one', () => {
    const none = (b: TileBuilding, over: Partial<Home> = {}) => facadeOf(b, FRONT, null, home(over));
    expect(none(house(), { attached: true })).toBeNull();
    expect(none(house({ tyyp: 20 }))).toBeNull();
    expect(none(house({ h: 15 }))).toBeNull();
    const wide = house().roofs.map((v, i) => (i % 3 === 1 ? v : v * 2.5));
    expect(none(house({ roofs: wide, size: [30, 6.2, 20] }))).toBeNull();
    // one round a yard is as large as its roofs, not as the box round it
    expect(none(house({ size: [30, 6.2, 20] }))).not.toBeNull();
    expect(none(house(), { floors: 5 })).toBeNull();
  });
});

describe('a door and the windows of a facade', () => {
  const b = box();
  const f = made(b, { year: 1975, floors: 2 });
  const garage = f.windows.find((w) => w.plan?.garage);

  it('moved away lets a window into its place, and back hides that again', () => {
    const was = front(b);
    const before = drawn(b, f, [was]);
    const moved = doorAt(walls(b), { x: 0, y: 0, z: -4.5, nx: 0, nz: -1 });
    if (!moved) throw new Error('no room');
    const after = drawn(b, f, [moved]);
    expect(before.some((w) => same(w, was, 1, 3))).toBe(false);
    expect(after.some((w) => same(w, was, 1, 3))).toBe(true);
    // none is under the door in its new place
    expect(after.some((w) => same(w, moved, 0.9, 1.5))).toBe(false);
    expect(drawn(b, f, [was])).toEqual(before);
  });

  it('put on the garage takes its place', () => {
    if (!garage) throw new Error('no garage');
    const there = doorAt(walls(b), { ...garage, y: 0 });
    expect(there && drawn(b, f, [there]).some((w) => w.plan?.garage)).toBe(false);
    expect(drawn(b, f, [front(b)]).some((w) => w.plan?.garage)).toBe(true);
  });

  it('stands on the floor where the wall lets it, and lower under a low roof', () => {
    const low = withLowRoof();
    const on = (x: number, z: number, nx: number, nz: number) => {
      const door = doorAt(walls(low), { x, y: 0, z, nx, nz });
      if (!door) throw new Error('no door');
      return door;
    };
    expect(thresholdOf(on(0, 4, 0, 1), 0.7)).toBeCloseTo(0.7);
    expect(thresholdOf(on(10, 1, 1, 0), 0.7)).toBeLessThan(0.35);
  });
});

describe('a planned window put right', () => {
  const b = house();
  const f = made(b, { year: 1980 });
  const all = drawn(b, f, [front(b)]);
  const window = all.find((w) => w.plan?.like === 2 && Math.abs(w.nx) > 0.9);
  if (!window) throw new Error('no window');
  const place = ordinary(window, f.kind);

  it('takes another kind, the house\'s usual one too, and goes back to its own', () => {
    for (const kind of [1, 3, 4]) {
      const changes = setWindow(fittings(b, f), NO_CHANGES, window, kind);
      expect(changes?.panes).toEqual([{ ...place, kind }]);
      const now = drawn(b, f, [front(b)], changes ?? {});
      expect(now.filter((w) => same(w, window, 0.3, 0.3)).map((w) => w.own ?? f.kind)).toEqual([WINDOWS[kind]]);
      const back = changes && setWindow(fittings(b, f, changes), changes, window, 2);
      expect(back?.panes).toEqual([]);
    }
  });

  it('leaves room for one more on the street side of a house with no garage there', () => {
    for (const [, of, over] of HOMES.slice(0, 4)) {
      const plan = made(of, over);
      const wall = walls(of).find((w) => w.nz > 0.9)!;
      const spots = Array.from({ length: 40 }, (_, i) => wall.from + ((wall.to - wall.from) * i) / 39).map((u) => ({ x: u, y: plan.floor + 1.6, z: wall.off, nx: 0, nz: 1 }));
      expect(spots.some((t) => toggleWindow(fittings(of, plan), NO_CHANGES, t)?.added.length === 1)).toBe(true);
    }
  });

  it('goes at a touch and comes back at the next, as it was', () => {
    const gone = toggleWindow(fittings(b, f), NO_CHANGES, window);
    expect(gone?.gone).toEqual([place]);
    expect(drawn(b, f, [front(b)], gone ?? {})).toHaveLength(all.length - 1);
    const back = gone && toggleWindow(fittings(b, f, gone), gone, place);
    expect(back).toMatchObject({ gone: [], added: [] });
  });

  it('keeps its own kind where the asked one has no room', () => {
    // right under the ridge
    const top = all.reduce((high, w) => (w.y > high.y ? w : high));
    const asked = drawn(b, f, [front(b)], { panes: [{ ...ordinary(top, f.kind), kind: 5 }] });
    expect(setWindow(fittings(b, f), NO_CHANGES, top, 5)).toBeNull();
    expect(asked).toEqual(all);
  });

  it('does not come back onto a window that was put beside it while it was smaller', () => {
    const level = box();
    const plan = made(level, { year: 1975, floors: 2 });
    const clear = (now: WindowSpot[]) => now.every((o) => now.every((q) => o === q || !same(o, q, ((o.own ?? plan.kind).width + (q.own ?? plan.kind).width) / 2, 1)));
    let refused = 0;
    for (const w of drawn(level, plan, [front(level)]).filter((o) => o.plan?.like === 2)) for (const aside of [-1.9, -1.85, -1.8, -1.7, 1.7, 1.8, 1.85, 1.9]) {
      const small = setWindow(fittings(level, plan), NO_CHANGES, w, 4);
      const spot = ordinary(w, plan.kind);
      const two = small && toggleWindow(fittings(level, plan, small), small, { ...spot, x: spot.x + w.nz * aside, z: spot.z - w.nx * aside });
      if (two?.added.length !== 1) continue;
      const back = setWindow(fittings(level, plan, two), two, w, 2);
      if (!back) refused++;
      // a change that forgets its kind all the same draws no window on another
      for (const changes of [back ?? two, { ...two, panes: [] }]) expect(clear(drawn(level, plan, [front(level)], changes))).toBe(true);
    }
    expect(refused).toBeGreaterThan(0);
  });
});

describe('windows of other heights than the rest of their storey', () => {
  const b = box();
  const f = made(b, { year: 1975, floors: 2 });
  const row = (n: number) => f.floor + n * f.storey + 1.6;
  const changed = (w: WindowSpot, kind: number) => {
    const changes = setWindow(fittings(b, f), NO_CHANGES, w, kind);
    return changes && drawn(b, f, [front(b)], changes).find((o) => o.own === WINDOWS[kind]);
  };

  it('stand as the others do once they are of their kind: the stairs\' and the garage\'s', () => {
    const stairs = f.windows.find((w) => w.plan?.kind.height === 1.95)!;
    const garage = f.windows.find((w) => w.plan?.garage)!;
    expect(changed(stairs, 3)?.y).toBeCloseTo(row(1));
    expect(changed(garage, 3)?.y).toBeCloseTo(row(0));
  });

  it('come back from a touch anywhere on where they were', () => {
    for (const w of f.windows.filter((o) => o.plan && !o.plan.garage && o.plan.kind.width > 2)) {
      const gone = toggleWindow(fittings(b, f), NO_CHANGES, w)!;
      for (const aside of [-1, 1]) {
        const t = { ...w, x: w.x + w.nz * aside, z: w.z - w.nx * aside, y: w.y - 0.6 };
        expect(toggleWindow(fittings(b, f, gone), gone, t)).toMatchObject({ gone: [], added: [] });
      }
    }
  });
});

describe('a long farmhouse', () => {
  const [x, z] = [12, 5];
  const long = (eaves: number) => {
    const ridge = eaves + 4.3;
    return house({
      h: ridge, size: [24, ridge, 10],
      walls: [
        ...quad([-x, 0, z], [x, 0, z], [x, eaves, z], [-x, eaves, z]), ...quad([x, 0, -z], [-x, 0, -z], [-x, eaves, -z], [x, eaves, -z]),
        ...quad([x, 0, z], [x, 0, -z], [x, eaves, -z], [x, eaves, z]), ...quad([-x, 0, -z], [-x, 0, z], [-x, eaves, z], [-x, eaves, -z]),
        x, eaves, z, x, eaves, -z, x, ridge, 0, -x, eaves, -z, -x, eaves, z, -x, ridge, 0,
      ],
      roofs: [...quad([-x, eaves, z], [x, eaves, z], [x, ridge, 0], [-x, ridge, 0]), ...quad([x, eaves, -z], [-x, eaves, -z], [-x, ridge, 0], [x, ridge, 0])],
    });
  };
  /** the widest stretch without a window along its back, on one storey */
  const bare = (eaves: number, over: Partial<Home>, row = 0) => {
    const f = made(long(eaves), { year: 1890, ...over });
    const us = f.windows.filter((w) => w.nz < -0.9 && Math.floor((w.y - f.floor) / f.storey) === row).map((w) => w.x).sort((a, b) => a - b);
    return Math.max(...[...us, x].map((u, i) => u - (us[i - 1] ?? -x)));
  };

  it('has windows all along its back, and not at one end', () => {
    expect(bare(2.7, { rooms: 5, net: 173 })).toBeLessThan(8.5);
    // also where there are few
    expect(bare(2.7, { rooms: 2, net: 50 })).toBeLessThan(8.5);
  });

  it('has them so upstairs too', () => {
    const big = { floors: 2, rooms: 12, net: 250 };
    expect(bare(5.6, big)).toBeLessThan(8.5);
    expect(bare(5.6, big, 1)).toBeLessThan(13);
  });
});

describe('changes on a facade one after another', () => {
  const b = box();
  const f = made(b, { year: 1975, floors: 2 });
  const big = f.windows.find((w) => w.plan?.kind.width === 2.5 && !w.plan.garage)!;

  it('put a window where a garage door was guessed, and take it away again', () => {
    const garage = f.windows.find((w) => w.plan?.garage)!;
    const gone = toggleWindow(fittings(b, f), NO_CHANGES, garage)!;
    const put = toggleWindow(fittings(b, f, gone), gone, garage)!;
    expect(put).toMatchObject({ gone: gone.gone, added: [{ x: expect.closeTo(garage.x, 0) as number }] });
    const now = drawn(b, f, [front(b)], put);
    expect(now.some((w) => w.plan?.garage)).toBe(false);
    expect(now.filter((w) => !w.plan)).toHaveLength(1);
    expect(toggleWindow(fittings(b, f, put), put, now.find((w) => !w.plan)!)).toEqual(gone);
  });

  it('give glass from the floor to a window over a cellar\'s', () => {
    const high = box(7.2);
    const on = made(high, { year: 1975, floors: 2 });
    const over = on.windows.filter((w) => w.plan?.like === 2 && w.y < on.floor + on.storey && on.windows.some((o) => o.y < on.floor && Math.hypot(o.x - w.x, o.z - w.z) < 0.2));
    expect(over.length).toBeGreaterThan(0);
    for (const w of over) expect(setWindow(fittings(high, on), NO_CHANGES, w, 6)).not.toBeNull();
  });

  it('keep a window that was made small when a door comes near it, and the planned one goes', () => {
    const panes = [{ ...ordinary(big, f.kind), kind: 4 }];
    const at = (w: OnWall) => ({ ...w, y: 0, x: w.x + big.nz * 1.6, z: w.z - big.nx * 1.6 });
    const door = doorAt(walls(b), at(big)) ?? doorAt(walls(b), { ...big, y: 0, x: big.x - big.nz * 1.6, z: big.z + big.nx * 1.6 });
    if (!door) throw new Error('no door');
    const there = (changes: Partial<Changes>) => drawn(b, f, [door], changes).filter((w) => same(w, big, 0.3, 0.9) && Math.abs(w.y - big.y) < 1);
    expect(there({})).toEqual([]);
    expect(there({ panes })).toMatchObject([{ own: WINDOWS[4] }]);
  });

  it('bring a window back only where it is then drawn', () => {
    for (const w of f.windows.filter((o) => o.plan && !o.plan.garage && o.y < f.floor + f.storey)) for (let far = 0.8; far < 2.6; far += 0.05) {
      const gone = toggleWindow(fittings(b, f, {}, []), NO_CHANGES, w);
      const door = doorAt(walls(b), { ...w, y: 0, x: w.x + w.nz * far, z: w.z - w.nx * far });
      if (!gone || !door) continue;
      const back = toggleWindow(fittings(b, f, gone, [door]), gone, w);
      if (back && back.gone.length === 0) expect(drawn(b, f, [door], back).some((o) => o.plan && same(o, w, 0.1, 0.1))).toBe(true);
    }
  });
});

describe('a gable with the front door', () => {
  it('has a window over the door on the next storey', () => {
    const quads = (x: number, z: number) => quad([-x, 0, z], [x, 0, z], [x, 5.6, z], [-x, 5.6, z]);
    const b = house({
      h: 8.1, size: [6, 8.1, 9],
      walls: [...quads(3, 4.5), -3, 5.6, 4.5, 3, 5.6, 4.5, 0, 8.1, 4.5, ...quad([3, 0, -4.5], [-3, 0, -4.5], [-3, 5.6, -4.5], [3, 5.6, -4.5]), 3, 5.6, -4.5, -3, 5.6, -4.5, 0, 8.1, -4.5,
        ...quad([3, 0, 4.5], [3, 0, -4.5], [3, 5.6, -4.5], [3, 5.6, 4.5]), ...quad([-3, 0, -4.5], [-3, 0, 4.5], [-3, 5.6, 4.5], [-3, 5.6, -4.5])],
      roofs: [...quad([-3, 5.6, 4.5], [0, 8.1, 4.5], [0, 8.1, -4.5], [-3, 5.6, -4.5]), ...quad([0, 8.1, 4.5], [3, 5.6, 4.5], [3, 5.6, -4.5], [0, 8.1, -4.5])],
    });
    const f = made(b, { year: 1980, floors: 2 });
    expect(f.windows.some((w) => w.nz > 0.9 && w.y > f.floor + f.storey && w.y < f.floor + 2 * f.storey)).toBe(true);
  });
});

describe('what the register says of a home', () => {
  const said = (kehand: unknown, pohi: object = {}) => readHome({ ehitis: { ehitisePohiandmed: pohi, ehitiseKehand: { kehand } } } as never);
  it('has the rooms of the house or of all homes in it, whichever are told', () => {
    const part = (n: string) => ({ ehitiseOsaPohiandmed: { tubadeArv: n } });
    expect(said([{ ehitiseOsad: { ehitiseOsa: [part('3'), part('2')] } }]).rooms).toBe(5);
    expect(said({ ehitiseOsad: { ehitiseOsa: part('4') } }, { tubadeArv: '4' }).rooms).toBe(4);
    expect(said([null, { ehitiseOsad: { ehitiseOsa: [null, part('3')] } }]).rooms).toBe(3);
    expect(said(null).rooms).toBeNull();
    expect(readHome(null)).toEqual({ year: null, floors: null, rooms: null, net: null, attached: false });
  });
});

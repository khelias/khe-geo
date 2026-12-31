import { describe, expect, it } from 'vitest';
import { setWindow, toggleOpen, toggleWindow } from '../src/house/repair.ts';
import { lowParts } from '../src/house/canopy.ts';
import { house, withLowRoof } from '../src/house/fixture.ts';
import { doorAt, NO_CHANGES, touched, USUAL, WINDOWS, wallsOf, windowsOf, type Changes, type Fittings } from '../src/house/shape.ts';

const b = withLowRoof();
const low = lowParts(b);

describe('a touch on a part under a lower roof', () => {
  const spot = { x: 10, z: 1 };
  const doorOn = (x: number, z: number, nx: number, nz: number) => doorAt(wallsOf(b), { x, y: 0, z, nx, nz });
  const beside = { low, doors: [doorOn(10, 1, 1, 0)] };

  it('opens it with the door under it, and another closes it again', () => {
    const open = toggleOpen(beside, NO_CHANGES, spot);
    expect(open?.open).toHaveLength(1);
    expect(open?.door).toMatchObject({ x: 6, nx: 1 });
    // closed by hand is not the same as never said
    expect(open && toggleOpen(beside, open, spot)).toEqual({ ...NO_CHANGES, open: [] });
  });

  it('leaves a door that was put elsewhere', () => {
    // the second is on the house's front, right beside the part
    for (const x of [1, 5.7]) {
      const door = { x, y: 0, z: 4, nx: 0, nz: 1 };
      const open = toggleOpen(beside, { ...NO_CHANGES, door }, spot);
      expect(open?.door).toBe(door);
      expect(open && toggleOpen(beside, open, spot)?.door).toBe(door);
    }
  });

  it('moves a door that was only guessed, and puts it back when it is closed', () => {
    const guessed = { x: 5, y: 0, z: 4, nx: 0, nz: 1 };
    const changes = { ...NO_CHANGES, door: guessed };
    const open = toggleOpen(beside, changes, spot, guessed);
    expect(open?.door).toMatchObject({ x: 6, nx: 1 });
    expect(open && toggleOpen(beside, open, spot, guessed)).toMatchObject({ open: [], door: guessed });
    // on the far side of the house it stays
    const far = { x: 0, y: 0, z: -4, nx: 0, nz: -1 };
    expect(toggleOpen({ low, doors: [doorOn(0, -4, 0, -1)] }, { ...NO_CHANGES, door: far }, spot, far)?.door).toEqual(far);
  });

  it('leaves the guessed place to a door that has come there meanwhile', () => {
    const guessed = { x: 2, y: 0, z: 4, nx: 0, nz: 1 };
    const open = toggleOpen(beside, { ...NO_CHANGES, door: guessed }, spot, guessed);
    const more = open && { ...open, doors: [{ ...guessed, kind: 0, paint: 0 }] };
    expect(more && toggleOpen(beside, more, spot, guessed)).toMatchObject({ open: [], door: null, doors: [{ x: 2 }] });
  });

  it('does not take the door from another side of the house', () => {
    const open = toggleOpen({ low, doors: [doorOn(0, -4, 0, -1)] }, NO_CHANGES, spot);
    expect(open).toMatchObject({ door: null, open: [{}] });
  });

  it('puts it beside another door that is there already', () => {
    const middle = toggleOpen(beside, NO_CHANGES, spot)?.door;
    if (!middle) throw new Error('no door');
    const next = toggleOpen(beside, { ...NO_CHANGES, doors: [{ ...middle, kind: 0, paint: 0 }] }, spot);
    expect(next?.door).toMatchObject({ x: 6, nx: 1 });
    expect(Math.abs((next?.door?.z ?? NaN) - middle.z)).toBeGreaterThanOrEqual(1.95);
  });

  it('does nothing where the roof is the house\'s own', () => {
    expect(toggleOpen(beside, NO_CHANGES, { x: 0, z: 4 })).toBeNull();
  });
});

describe('a touch on a window', () => {
  const walls = wallsOf(house());
  const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], USUAL, changes), storey: 2.9, kind: USUAL });

  it('takes it away and puts it back, and no more go than the page keeps', () => {
    const [first, second] = stands(NO_CHANGES).windows;
    if (!first || !second) throw new Error('no windows');
    const one = toggleWindow(stands(NO_CHANGES), NO_CHANGES, first, 1);
    if (!one) throw new Error('it stayed');
    expect(one.gone).toHaveLength(1);
    expect(toggleWindow(stands(one), one, second, 1)).toBeNull();
    expect(toggleWindow(stands(one), one, second)?.gone).toHaveLength(2);
    expect(toggleWindow(stands(one), one, first, 1)?.gone).toEqual([]);
  });
});

describe('a window of its own kind', () => {
  const walls = wallsOf(house());
  const stands = (changes: Changes, doors: Fittings['doors'] = []): Fittings =>
    ({ walls, doors, windows: windowsOf(house(), walls, 2.9, doors.filter((d) => d !== null), USUAL, changes), storey: 2.9, kind: USUAL });
  const [WIDE, PLAIN, SMALL] = [2, 3, 4];
  const plain = stands(NO_CHANGES);
  const [first] = plain.windows;
  if (!first) throw new Error('no windows');
  const wide = setWindow(plain, NO_CHANGES, first, WIDE);
  if (!wide) throw new Error('no room');

  it('changes alone and keeps its middle, and the rest stay', () => {
    const [now, ...rest] = stands(wide).windows;
    expect(now).toEqual({ ...first, own: WINDOWS[WIDE] });
    expect(rest).toEqual(plain.windows.slice(1));
    expect(setWindow(stands(wide), wide, first, PLAIN)?.panes).toMatchObject([{ kind: PLAIN }]);
    expect(setWindow(stands(wide), wide, first, WINDOWS.indexOf(USUAL))?.panes).toEqual([]);
  });

  it('is found by a touch on all of it, and goes with its kind', () => {
    const edge = { ...first, x: first.x + first.nz * 1, z: first.z - first.nx * 1 };
    expect(touched(plain.windows, edge, USUAL)).toBeNull();
    expect(touched(stands(wide).windows, edge, USUAL)).toMatchObject({ x: first.x });
    expect(toggleWindow(stands(wide), wide, first)).toMatchObject({ gone: [{ x: first.x }], panes: [] });
  });

  it('is refused under the eaves where only a lower kind has room, and with none said all is as it was', () => {
    const [LARGE, top] = [5, walls.find((w) => w.nx === first.nx && w.nz === first.nz)?.top ?? NaN];
    const high = { ...first, y: top - 0.8, lit: false, ground: false };
    const only = { ...plain, windows: [high] };
    expect(setWindow(only, NO_CHANGES, high, SMALL)).not.toBeNull();
    expect(setWindow(only, NO_CHANGES, high, LARGE)).toBeNull();
    expect(stands({ ...NO_CHANGES, panes: [] }).windows).toEqual(windowsOf(house(), walls, 2.9, []));
    for (const w of plain.windows) expect(w).not.toHaveProperty('own');
  });

  it('takes the last kind that is said of it, the usual one too', () => {
    const say = (...kinds: number[]) => stands({ ...NO_CHANGES, panes: kinds.map((kind) => ({ ...first, kind })) }).windows[0]?.own;
    expect(say(WIDE, PLAIN)).toBe(WINDOWS[PLAIN]);
    expect(say(WIDE, WINDOWS.indexOf(USUAL))).toBeUndefined();
  });

  it('is refused where a door, the wall\'s end or another window is in its way, and a link that has it draws the usual', () => {
    const door = doorAt(walls, { ...first, y: 0, x: first.x + first.nz * 1.6, z: first.z - first.nx * 1.6 });
    expect(door).not.toBeNull();
    const beside = stands(NO_CHANGES, [door]);
    expect(touched(beside.windows, first, USUAL)).not.toBeNull();
    expect(setWindow(beside, NO_CHANGES, first, WIDE)).toBeNull();
    for (const w of stands(wide, [door]).windows) expect(w.own).toBeUndefined();
    const wall = walls.find((o) => o.nx === first.nx && o.nz === first.nz);
    if (!wall) throw new Error('no wall');
    const end = { ...first, x: wall.off * wall.nx + (wall.from + 0.8) * wall.nz, z: wall.off * wall.nz - (wall.from + 0.8) * wall.nx };
    const only = { ...plain, windows: [{ ...end, lit: false, ground: true }] };
    expect(setWindow(only, NO_CHANGES, end, SMALL)).not.toBeNull();
    expect(setWindow(only, NO_CHANGES, end, WIDE)).toBeNull();
    const next = { ...first, x: first.x + first.nz * 1.6, z: first.z - first.nx * 1.6, lit: false, ground: true };
    expect(setWindow({ ...plain, windows: [first, next] }, NO_CHANGES, first, WIDE)).toBeNull();
    expect(setWindow({ ...plain, windows: [first, next] }, NO_CHANGES, first, SMALL)).not.toBeNull();
  });

  it('keeps a new window off a wide one, and has no more of them than the page keeps', () => {
    const beside = { ...first, x: first.x + first.nz * 1.5, z: first.z - first.nx * 1.5 };
    const added = toggleWindow(stands(wide), wide, beside)?.added[0];
    if (added) expect(Math.hypot(added.x - first.x, added.z - first.z)).toBeGreaterThan(1.9);
    const second = plain.windows[1];
    if (!second) throw new Error('one window');
    expect(setWindow(stands(wide), wide, second, WIDE, 1)).toBeNull();
    expect(setWindow(stands(wide), wide, first, PLAIN, 1)).not.toBeNull();
  });
});

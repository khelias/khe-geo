import { describe, expect, it } from 'vitest';
import { giveKind, MOST, setWindow, toggleOpen, toggleWindow } from '../src/house/repair.ts';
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

describe('glass from the floor', () => {
  const walls = wallsOf(house());
  const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], USUAL, changes), storey: 2.9, kind: USUAL });
  const GLASS = WINDOWS.findIndex((k) => k.floor);
  const [glass] = WINDOWS.slice(GLASS);
  // the wall with the most room
  const wall = [...walls].sort((a, z) => z.to - z.from - (a.to - a.from))[0];
  if (!glass || !wall) throw new Error('no wall');
  const on = (u: number, y = 1.625) => ({ x: wall.off * wall.nx + u * wall.nz, y, z: wall.off * wall.nz - u * wall.nx, nx: wall.nx, nz: wall.nz });
  const middle = (wall.from + wall.to) / 2;
  const u = (w: { x: number; z: number }) => w.x * wall.nz - w.z * wall.nx;
  const mine = (f: Fittings) => f.windows.filter((w) => w.own === glass).sort((a, z) => u(a) - u(z));
  /** only these windows on that wall, each of glass */
  const row = (...at: number[]) => {
    const bare = stands(NO_CHANGES).windows.filter((w) => w.nx === wall.nx && w.nz === wall.nz);
    return at.reduce<Changes>((now, x) => {
      const more = { ...now, added: [...now.added, on(x)] };
      const got = giveKind(stands(more), more, on(x), GLASS);
      if (!got) throw new Error('no room');
      return got.changes;
    }, { ...NO_CHANGES, gone: bare });
  };

  it('stands on the floor, and another kind in its place is as high as before', () => {
    const now = row(middle);
    const [w] = mine(stands(now));
    expect(w && w.y - glass.height / 2).toBeCloseTo(0.1, 1);
    const back = w && setWindow(stands(now), now, w, WINDOWS.indexOf(USUAL));
    expect(back?.panes).toEqual([]);
    expect(back && stands(back).windows.find((o) => Math.abs(u(o) - middle) < 0.1)?.y).toBeCloseTo(1.625);
    expect(w && toggleWindow(stands(now), now, w)?.added).toEqual([]);
  });

  it('comes frame to frame with its like, also as a link keeps it', () => {
    const two = row(middle - 1.7, middle + 1.2);
    const gap = (f: Fittings) => { const [a, z] = mine(f); return a && z ? u(z) - u(a) - glass.width : NaN; };
    expect(gap(stands(two))).toBeGreaterThanOrEqual(0.15 - 1e-9);
    expect(gap(stands(two))).toBeLessThan(0.3);
    const dm = <T extends { x: number; y: number; z: number }>(w: T): T => ({ ...w, x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 10) / 10, z: Math.round(w.z * 10) / 10 });
    for (const by of [-0.05, 0.05]) {
      const sent = { ...two, added: two.added.map(dm), panes: two.panes.map(dm) };
      const nudged = { ...sent, added: sent.added.map((w, i) => ({ ...w, ...(i && { x: w.x + by * wall.nz, z: w.z - by * wall.nx }) })) };
      expect(mine(stands(nudged))).toHaveLength(2);
    }
  });

  it('is refused where the wall has no room within reach, and when too many are of their own kind', () => {
    const short = { ...wall, to: wall.from + 3 };
    const f = { ...stands(NO_CHANGES), walls: [{ ...short, tris: wall.tris.map(([a, c, d]) => [a, c, d].map(([x, y]) => [Math.min(x, short.to), y] as const) as unknown as typeof wall.tris[number]) }], windows: [{ ...on(wall.from + 1.5), lit: false, ground: true }] };
    expect(giveKind(f, NO_CHANGES, on(wall.from + 1.5), GLASS)).toBeNull();
    const one = { ...NO_CHANGES, gone: stands(NO_CHANGES).windows, added: [on(middle)] };
    expect(giveKind(stands(one), one, on(middle), GLASS, { ...MOST, panes: 0 })).toBeNull();
    expect(giveKind(stands(one), one, on(middle), GLASS)).not.toBeNull();
  });

  it('keeps both of two that a hand has put side by side, wherever a link rounds them', () => {
    const dm = <T extends { x: number; y: number; z: number }>(w: T): T => ({ ...w, x: Math.round(w.x * 10) / 10, y: Math.round(w.y * 10) / 10, z: Math.round(w.z * 10) / 10 });
    for (let i = 0; i < 40; i++) {
      const two = row(middle - 1.7 + i * 0.013, middle + 1.2 + i * 0.027);
      expect(mine(stands({ ...two, gone: two.gone.map(dm), added: two.added.map(dm), panes: two.panes.map(dm) }))).toHaveLength(2);
    }
  });

  it('for the whole house stands on the floor too, and the windows taken away stay away', () => {
    const all = (kind: number, changes: Changes) => windowsOf(house(), walls, 2.9, [], { ...(WINDOWS[kind] ?? USUAL), step: USUAL.step }, changes);
    const rows = all(GLASS, NO_CHANGES);
    expect(rows.length).toBeGreaterThan(0);
    for (const w of rows) for (const o of rows) if (w !== o && w.nx === o.nx && w.nz === o.nz) expect(Math.hypot(w.x - o.x, w.z - o.z)).toBeGreaterThan(glass.width);
    const without = { ...NO_CHANGES, gone: stands(NO_CHANGES).windows };
    expect(all(GLASS, without)).toEqual([]);
    const [low] = all(GLASS, { ...without, added: [on(middle)] });
    expect(low && low.y - glass.height / 2).toBeCloseTo(0.1, 1);
    // one that was added while all were of glass
    const put = toggleWindow({ ...stands(without), windows: [], kind: { ...glass, step: 2.5 } }, NO_CHANGES, on(middle));
    expect(put?.added[0]?.y).toBeCloseTo(1.6);
    const usual = put && all(WINDOWS.indexOf(USUAL), { ...without, added: put.added })[0];
    expect(usual?.y).toBeCloseTo(1.6);
  });
});

it('a window\'s kind changes no other window, whichever was changed first', () => {
  const walls = wallsOf(house());
  const [SIX, WIDE, SMALL, LARGE] = [0, 2, 4, 5];
  const kind = { ...(WINDOWS[WIDE] ?? USUAL), step: 2.5 };
  const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], kind, changes), storey: 2.9, kind });
  const [a, z] = [-1.2, 1.15].map((x) => ({ x, y: 1.6, z: -4, nx: 0, nz: -1 }));
  if (!a || !z) throw new Error('no spots');
  let now: Changes = { ...NO_CHANGES, gone: stands(NO_CHANGES).windows, added: [a, z] };
  for (const [w, k] of [[a, SMALL], [z, LARGE], [a, SIX]] as const) {
    const next = setWindow(stands(now), now, w, k);
    if (!next) throw new Error('no room');
    now = next;
  }
  expect(stands(now).windows.map((w) => w.own)).toEqual([WINDOWS[SIX], WINDOWS[LARGE]]);
  // the common kind needs no word of its own, also where the page has a step of its own
  expect(setWindow(stands(now), now, a, SMALL)?.panes).toHaveLength(2);
  const back = setWindow(stands({ ...now, panes: now.panes.filter((p) => p.kind === SIX) }), { ...now, panes: now.panes.filter((p) => p.kind === SIX) }, a, WIDE);
  expect(back?.panes).toEqual([]);
});

describe('a window beside one of another kind', () => {
  const walls = wallsOf(house());
  const GLASS = WINDOWS.findIndex((k) => k.floor);
  const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], USUAL, changes), storey: 2.9, kind: USUAL });
  const back = (x: number) => ({ x, y: 1.6, z: -4, nx: 0, nz: -1 });
  const bare = { ...NO_CHANGES, gone: stands(NO_CHANGES).windows };
  const there = (changes: Changes) => stands(changes).windows.filter((w) => w.nz < 0).map((w) => [Math.round(w.x * 10) / 10, w.own ? WINDOWS.indexOf(w.own) : null]);

  it('is never swallowed by it', () => {
    for (let x = -4.4; x < 1; x += 0.1) {
      const two = { ...bare, added: [back(x), back(x + 1.8)] };
      const got = giveKind(stands(two), two, back(x), GLASS);
      if (got) expect(there(got.changes)).toHaveLength(2);
    }
  });

  it('does not come back into its place', () => {
    const one = { ...bare, added: [back(0.1)] };
    const got = giveKind(stands(one), one, back(0.1), GLASS);
    if (!got) throw new Error('no room');
    const more = toggleWindow(stands(got.changes), got.changes, back(-2));
    if (more) expect(there(more)).toContainEqual([0.1, GLASS]);
  });
});

it('a touch or a kind never makes a window that is not drawn', () => {
  const walls = wallsOf(house());
  // the same numbers every time
  let n = 7;
  const random = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
  for (let i = 0; i < 400; i++) {
    const kind = { ...(WINDOWS[i % WINDOWS.length] ?? USUAL), step: i % 2 ? 2.5 : 2.9 };
    const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], kind, changes), storey: 2.9, kind });
    let now: Changes = NO_CHANGES;
    for (let j = 0; j < 8; j++) {
      const f = stands(now);
      const window = f.windows[Math.floor(random() * f.windows.length)];
      if (window && random() < 0.5) {
        const got = giveKind(f, now, window, Math.floor(random() * WINDOWS.length));
        if (!got) continue;
        now = got.changes;
        expect(stands(now).windows).toHaveLength(f.windows.length);
      } else {
        const spot = { x: (random() - 0.5) * 12, y: 1 + random() * 1.5, z: -4, nx: 0, nz: -1 };
        const [there, next] = [touched(f.windows, spot, kind), toggleWindow(f, now, spot)];
        if (!next) continue;
        now = next;
        const { windows } = stands(now);
        if (there) expect(windows).toHaveLength(f.windows.length - 1);
        // one that comes back to its own place may take the place of one that was added beside it
        else expect(windows.some((w) => !f.windows.some((o) => o.nx === w.nx && o.nz === w.nz && Math.hypot(o.x - w.x, o.z - w.z) < 0.3))).toBe(true);
      }
    }
  }
});

it('a window goes back to the common kind in the house\'s own row, however near that stands', () => {
  const walls = wallsOf(house());
  for (const common of [5, 6]) {
    const kind = { ...(WINDOWS[common] ?? USUAL), step: 2.9 };
    const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], kind, changes), storey: 2.9, kind });
    for (const w of stands(NO_CHANGES).windows) {
      const small = setWindow(stands(NO_CHANGES), NO_CHANGES, w, 4);
      expect(small && setWindow(stands(small), small, w, common)?.panes).toEqual([]);
    }
  }
});

it('a window that was taken away comes back to its own place, of every kind', () => {
  const walls = wallsOf(house());
  for (const [i, each] of WINDOWS.entries()) {
    for (const step of [2.5, 2.9]) {
      const stands = (changes: Changes): Fittings => ({ walls, doors: [], windows: windowsOf(house(), walls, 2.9, [], { ...each, step }, changes), storey: 2.9, kind: { ...each, step } });
      const all = stands(NO_CHANGES);
      for (const w of all.windows) {
        const without = toggleWindow(all, NO_CHANGES, w);
        const back = without && toggleWindow(stands(without), without, w);
        expect(back && stands(back).windows.map((o) => [o.x, o.z]), `kind ${String(i)}`).toEqual(all.windows.map((o) => [o.x, o.z]));
        // and the kind that it has already moves nothing
        expect(giveKind(all, NO_CHANGES, w, i)?.changes).toBe(NO_CHANGES);
      }
    }
  }
});

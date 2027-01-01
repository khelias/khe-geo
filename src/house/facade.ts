// Where an Estonian home of its kind and time usually has its windows: on the street, on the garden and at the ends. Nobody
// publishes where they are, so this is a guess, learnt from photographs of such houses. The same every time for the same house.
import { bearingOf, sideOfWall, WAY, type Side } from './front.ts';
import type { Home } from './register.ts';
import {
  doorAt, doorOn, eavesOf, isLevel, isSmall, MIDDLE, nines, overDoor, roofOver, spot, USUAL, whole, wallsOf, WINDOWS,
  type DoorSpot, type OnWall, type Planned, type Wall, type WindowKind, type WindowSpot,
} from './shape.ts';
import type { TileBuilding } from '../state/types.ts';

/** farm: of wood, from before the war; villa: a steep roof, 1942 to 1962; box: a level roof, 1959 to 1992; late: a gable of those
 * years; cube and nordic: a level roof and a gable since then. */
export type HouseType = 'farm' | 'villa' | 'box' | 'late' | 'cube' | 'nordic';

export interface Facade {
  type: HouseType;
  windows: WindowSpot[];
  /** the one of `WINDOWS` that a window without a kind of its own is, as one more that somebody puts there */
  kind: WindowKind;
  /** how high the lowest floor is over the ground */
  floor: number;
  storey: number;
}

/** Of a window that is like none of `WINDOWS`. */
const NO_WINDOW = -1;
/** `most` is the one of `WINDOWS` that it is of the size of; it is called that only when it has as many bars. */
const planned = (most: number, width: number, height: number, sill: number, posts: number[] = [], rails: number[] = [], more: Partial<Planned & WindowKind> = {}): Planned => {
  const { floor, fixed, garage } = more;
  const kind = WINDOWS[most];
  const like = kind?.posts.length === posts.length && kind.rails.length === rails.length ? most : NO_WINDOW;
  return { like, up: 0, kind: { width, height, sill, step: 0, posts, rails, ...(floor && { floor }) }, ...(fixed && { fixed }), ...(garage && { garage }) };
};
/** The kind that one more window gets, a place in `WINDOWS`: of the house's time, and narrow enough to have room between the others. */
const MORE: Record<HouseType, number> = { farm: 0, villa: 1, box: 1, late: 1, cube: 3, nordic: 3 };
const FIXED = { fixed: true } as const;
/** `big` is the living room's, `small` a bathroom's or a kitchen's, `slim` the one over the door. */
const KITS: Record<HouseType, Record<'room' | 'big' | 'small' | 'slim', Planned>> = {
  farm: {
    room: planned(0, 0.98, 1.45, 0.8, [0], [0.17, -0.17]), big: planned(0, 0.98, 1.45, 0.8, [0], [0.17, -0.17]),
    small: planned(4, 0.6, 0.8, 1.3, [], [0], FIXED), slim: planned(4, 0.7, 1.1, 1, [0]),
  },
  villa: {
    room: planned(1, 1.2, 1.35, 0.9, [0], [0.18]), big: planned(2, 1.8, 1.35, 0.9, [-0.18, 0.18], [0.18]),
    small: planned(4, 0.6, 0.8, 1.35, [], [], FIXED), slim: planned(4, 0.8, 1.15, 1.05, [0]),
  },
  box: {
    room: planned(2, 1.75, 1.35, 0.9, [0.17]), big: planned(5, 2.5, 1.45, 0.8, [-0.2, 0.2]),
    small: planned(4, 1.05, 0.75, 1.5, [0], [], FIXED), slim: planned(4, 0.95, 1.95, 0, [], [-0.17, 0.17], FIXED),
  },
  late: {
    room: planned(2, 1.5, 1.35, 0.9, [0.17]), big: planned(5, 2.3, 1.45, 0.8, [-0.2, 0.2]),
    small: planned(4, 0.75, 0.75, 1.5, [], [], FIXED), slim: planned(3, 0.9, 1.35, 0.9),
  },
  cube: {
    room: planned(3, 1.7, 1.5, 0.75, [0.2]), big: planned(6, 3.4, 2.25, 0.08, [-0.17, 0.17], [], { floor: true }),
    small: planned(4, 1.6, 0.55, 1.65, [], [], FIXED), slim: planned(3, 0.7, 1.6, 0.65, [], [], FIXED),
  },
  nordic: {
    room: planned(3, 1.25, 1.45, 0.8, [0]), big: planned(6, 2.9, 2.2, 0.08, [0], [], { floor: true }),
    small: planned(4, 0.8, 0.6, 1.6, [], [], FIXED), slim: planned(3, 0.65, 1.45, 0.8),
  },
};
const CELLAR = planned(4, 0.8, 0.36, 0, [], [], FIXED);
const ATTIC = planned(4, 0.6, 0.6, 0, [], [], FIXED);
const garage = (width: number): Planned => planned(NO_WINDOW, width, 2.15, 0.05, [], [0.25, 0, -0.25], { floor: true, fixed: true, garage: true });
const [ONE_CAR, TWO_CARS] = [garage(2.5), garage(4.8)];

/** How high the floor may be over the ground. */
const PLINTH: Record<HouseType, number> = { farm: 0.45, villa: 0.75, box: 0.8, late: 0.75, cube: 0.15, nordic: 0.3 };
const LEAST_PLINTH = 0.15;
/** A door with what is round it. */
const DOOR_M = 2.4;
/** Larger ones are not homes of one family. */
const MOST_M2 = 420;

const inner = (w: Wall) => w.to - w.from;
const isGrounded = (w: Wall) => w.foot < 0.6 && inner(w) > 1.2 && w.top > 2;
const ridgeOf = (roofs: readonly number[]) => roofs.reduce((top, v, i) => (i % 3 === 1 ? Math.max(top, v) : top), 0);
function eavesAt(walls: readonly Wall[]): number {
  const long = walls.filter((w) => isGrounded(w) && inner(w) > 3.5);
  return eavesOf(long.length > 0 ? long : walls);
}

/** What kind of house it is, by its year and by how much its roof rises over the eaves. */
export function houseType(b: Pick<TileBuilding, 'walls' | 'roofs'>, year: number | null, walls = wallsOf(b)): HouseType {
  // one with level roofs at two heights is level too
  const level = ridgeOf(b.roofs) - eavesAt(walls) < 1.3 || isLevel(b.roofs);
  const built = year ?? (level ? 1975 : 1955);
  if (built < 1942) return 'farm';
  if (built < 1993) return level && built > 1958 ? 'box' : built < 1963 ? 'villa' : 'late';
  return level ? 'cube' : 'nordic';
}

/** How high a door can stand where the floor is this high: lower where the roof over it is. */
export function thresholdOf({ wall, u, width }: Pick<DoorSpot, 'wall' | 'u' | 'width'>, floor: number): number {
  for (let at = floor; at > 0.05; at -= 0.1) if (whole(wall, u, width / 2 + 0.1, 0.35, at + DOOR_M)) return at;
  return Math.min(floor, 0.05);
}

/** The places of `n` in equal parts of a stretch. */
const spread = (from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 0.5)) / n);

/** A window that is wanted. Those ranked `EXTRA` and up only as far as the house has rooms for them. */
interface Wish { wall: Wall; u: number; low: number; plan: Planned; row: number; rank: number; /** on no storey: a dormer's, a cellar's or one under the ridge */ loose?: true; /** the stretch of wall that it shares evenly with others */ along?: Along }
interface Along { from: number; to: number }
const EXTRA = 0.7;

/** How much ground the roofs cover, square metres: a house round a yard covers much less than the box round it. */
const coveredOf = (roofs: readonly number[]) => nines(roofs).reduce((sum, [ax, , az, bx, , bz, cx, , cz]) => sum + Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2, 0);

/** The facade of a small house, its front on `side` with the door at `door`, null where nobody has a guess; null for a
 * building that the rule was not made for. */
export function facadeOf(b: Pick<TileBuilding, 'walls' | 'roofs' | 'northDeg' | 'size' | 'h' | 'tyyp'>, side: Side, door: OnWall | null, home: Home): Facade | null {
  // the roofs stand out over the walls
  const base = Math.min(b.size[0] * b.size[2], coveredOf(b.roofs));
  if (b.tyyp !== 10 || !isSmall(b) || base > MOST_M2 || home.attached || (home.floors ?? 1) > 3) return null;
  const walls = wallsOf(b);
  const grounded = walls.filter(isGrounded);
  if (grounded.length === 0) return null;
  const entrance = (door && doorAt(walls, door)) ?? doorOn(walls, WAY[side]);
  const eaves = eavesAt(walls);
  const type = houseType(b, home.year, walls);
  const kit = KITS[type];
  const level = type === 'box' || type === 'cube';
  const floors = Math.max(1, home.floors ?? Math.round(eaves / 3));
  // whole storeys under the eaves; the register may not count the one that a level roof shows
  const under = Math.max(1, level ? Math.min(Math.max(floors, Math.round(eaves / 3.2)), Math.floor((eaves + 0.2) / 2.5)) : Math.min(floors, Math.floor((eaves + 0.35) / 2.6)));
  const plinth = Math.max(LEAST_PLINTH, Math.min(PLINTH[type], eaves - under * 2.7));
  const floor = entrance ? Math.max(LEAST_PLINTH, thresholdOf(entrance, plinth)) : plinth;
  const storey = Math.max(2.6, Math.min(3.3, (eaves - floor) / under));

  const south = (s: Side) => -Math.cos((bearingOf(b, s) * Math.PI) / 180);
  const quarter = (n: number) => ((side + n) % 4) as Side;
  // the living side is behind the house, unless the sun is never there
  const garden = south(quarter(2)) > -0.6 ? quarter(2) : south(quarter(1)) > south(quarter(3)) ? quarter(1) : quarter(3);
  const onEntrance = (w: Wall) => entrance?.wall === w;

  const wishes: Wish[] = [];
  const wish = (wall: Wall, u: number, row: number, plan: Planned, rank: number, along?: Along) => {
    wishes.push({ wall, u, row, plan, rank, low: floor + row * storey + plan.kind.sill, ...(along && { along }) });
  };
  /** the upper storeys of a place, which a level house and an eaves wall have alike */
  const above = (wall: Wall, u: number, plan: Planned, rank: number, along?: Along) => {
    for (let row = 1; row < under; row++) wish(wall, u, row, plan, rank, along);
  };
  const column = (wall: Wall, u: number, plan: Planned, rank: number, ground = plan) => {
    wish(wall, u, 0, ground, rank);
    above(wall, u, plan, rank + 0.1);
  };

  const isWing = (w: Wall) => w.top < eaves - 1.2;
  function garageOf(): Wish | null {
    if (type === 'farm' || type === 'villa') return null;
    const stand = (wall: Wall, u: number, plan: Planned): Wish | null => {
      const { width } = plan.kind;
      const clear = !onEntrance(wall) || !entrance || Math.abs(entrance.u - u) > (entrance.width + width) / 2 + 0.3;
      return clear && whole(wall, u, width / 2 + 0.15, 0.3, 2.35) ? { wall, u, low: 0.05, plan, row: 0, rank: 0 } : null;
    };
    const streetFirst = (p: Wall, q: Wall) => Number(sideOfWall(q) === side) - Number(sideOfWall(p) === side) || inner(q) - inner(p);
    const [wing] = grounded.filter((w) => isWing(w) && w.top < 4.4 && inner(w) > 3.2 && sideOfWall(w) !== garden).sort(streetFirst);
    const inWing = wing && stand(wing, (wing.from + wing.to) / 2, inner(wing) > 6.2 && !onEntrance(wing) ? TWO_CARS : ONE_CAR);
    if (inWing || under < 2 || type === 'nordic') return inWing ?? null;
    // the ground floor of a house with two, beside its door rather than round the corner
    const [by] = grounded.filter((w) => sideOfWall(w) === side && inner(w) > 3.6).sort((p, q) => Number(onEntrance(p)) - Number(onEntrance(q)) || inner(q) - inner(p));
    if (!by) return null;
    if (!entrance || !onEntrance(by)) return stand(by, (by.from + by.to) / 2, ONE_CAR);
    const [left, right] = [entrance.u - 0.7 - by.from, by.to - entrance.u - 0.7];
    return Math.max(left, right) > 3.2 ? stand(by, left > right ? by.from + left / 2 : by.to - right / 2, ONE_CAR) : null;
  }
  const car = garageOf();

  /** Two and two, one under another, and what the roof has room for. */
  function gable(wall: Wall, first: boolean): void {
    const len = inner(wall);
    const mid = (wall.from + wall.to) / 2;
    const at = sideOfWall(wall);
    // the end of a house has few: two below where the sun or the garden is, one where it is not
    const sunny = at === garden || south(at) > 0.3;
    const us = len > 11.5 && sunny ? spread(wall.from + len * 0.06, wall.to - len * 0.06, 3) : len > 6.4 ? [mid - len * 0.22, mid + len * 0.22] : [mid];
    us.forEach((u, i) => {
      if (onEntrance(wall) && entrance && Math.abs(u - entrance.u) < 1.3) {
        above(wall, entrance.u, kit.slim, 0.5);
        return;
      }
      const living = first && at === garden && i === us.length - 1;
      const rank = sunny || i === 0 ? 0.4 : 0.9;
      wish(wall, u, 0, living ? kit.big : kit.room, rank);
      above(wall, u, kit.room, rank + 0.1);
    });
    const { sill, height } = kit.room.kind;
    const middle = floor + under * storey + sill + height / 2;
    // how wide the wall still is that high up
    const there = Array.from({ length: 61 }, (_, i) => wall.from + (len * i) / 60).filter((u) => whole(wall, u, 0.05, middle - 0.7, middle + 0.85));
    const [from, to] = [there[0], there.at(-1)];
    if (from === undefined || to === undefined || to - from < 0.9) {
      if (wall.top - eaves > 1.9) wishes.push({ wall, u: mid, row: under, low: wall.top - 1.45, plan: ATTIC, rank: 0.8, loose: true });
      return;
    }
    const centre = (from + to) / 2;
    if (to - from > 5.5) for (const way of [-1, 1]) wish(wall, centre + way * Math.min(len * 0.2, (to - from) / 2 - 1), under, kit.room, 0.6);
    else wish(wall, centre, under, type === 'nordic' || to - from < 1.6 ? kit.slim : kit.room, 0.5);
    if (wall.top - middle > 2.9) wishes.push({ wall, u: centre, row: under + 1, low: wall.top - 1.75, plan: ATTIC, rank: 0.8, loose: true });
  }

  /** Columns: large ones to the garden, the stairs' window over the door, small ones at the ends. */
  function underLevelRoof(wall: Wall, first: boolean): void {
    const len = inner(wall);
    const mid = (wall.from + wall.to) / 2;
    const at = sideOfWall(wall);
    if (entrance && onEntrance(wall)) {
      above(wall, entrance.u, kit.slim, 0.1);
      const sides = [[wall.from, entrance.u - 0.8], [entrance.u + 0.8, wall.to]] as const;
      const [wide, narrow] = sides[0][1] - sides[0][0] > sides[1][1] - sides[1][0] ? sides : [sides[1], sides[0]];
      if (wide[1] - wide[0] > 2.2) column(wall, (wide[0] + wide[1]) / 2, kit.room, 0.3);
      if (narrow[1] - narrow[0] > 2.4) column(wall, (narrow[0] + narrow[1]) / 2, kit.small, 0.9);
    } else if (car?.wall === wall) for (const u of spread(wall.from, wall.to, len > 7 ? 2 : 1)) above(wall, u, kit.room, 0.4);
    else if (at === garden) {
      const us = spread(wall.from, wall.to, len > 9.5 ? 3 : len > 4.6 ? 2 : 1);
      us.forEach((u, i) => { column(wall, u, kit.room, 0.3 + i * 0.1, first && i === us.length - 1 ? kit.big : kit.room); });
    } else if (at === side) column(wall, mid, kit.room, 0.5);
    else {
      const [x, z] = WAY[side];
      // which way along the wall the street is
      const way = (wall.nz * x - wall.nx * z) > 0 ? 1 : -1;
      if (len > 6 && (south(at) > -0.3 || first)) {
        column(wall, mid - way * len * 0.25, kit.room, 0.5);
        column(wall, mid + way * len * 0.2, kit.small, 0.9);
      } else column(wall, mid + way * len * 0.12, kit.small, 0.6);
    }
  }

  function underEaves(wall: Wall, first: boolean): void {
    const len = inner(wall);
    const row = type === 'farm';
    if (entrance && onEntrance(wall)) {
      for (const [from, to] of [[wall.from, entrance.u - 0.75], [entrance.u + 0.75, wall.to]] as const) {
        if (to - from < 1.7) continue;
        const along = { from, to };
        spread(from, to, row ? Math.max(1, Math.round((to - from) / 2.7)) : to - from > 7 ? 2 : 1).forEach((u, i) => {
          wish(wall, u, 0, kit.room, 0.2 + i * 0.1, along);
          above(wall, u, kit.room, 0.6 + i * 0.1, along);
        });
      }
      above(wall, entrance.u, kit.slim, 0.5);
      return;
    }
    const n = isWing(wall) ? (len > 5 ? 2 : 1) : row ? Math.max(1, Math.round(len / 3.4)) : len > 12 ? 3 : len > 5 ? 2 : 1;
    const toGarden = sideOfWall(wall) === garden;
    const along = { from: wall.from, to: wall.to };
    spread(wall.from, wall.to, n).forEach((u, i) => {
      const living = toGarden && first && i === n - 1 && len > 4;
      const plan = !row && !toGarden && i % 2 === 1 ? kit.small : kit.room;
      // a long wall has its next one before a short one has
      const more = (0.1 * i) / n;
      wish(wall, u, 0, living ? kit.big : plan, living ? 0.3 : i === 0 ? 0.4 : EXTRA + more, along);
      above(wall, u, plan, i === 0 || living ? 0.5 : 0.8 + more, along);
    });
  }

  for (const at of [0, 1, 2, 3] as const) {
    grounded.filter((w) => sideOfWall(w) === at).sort((p, q) => inner(q) - inner(p)).forEach((wall, nth) => {
      if (inner(wall) < 2) return;
      if (wall.top > eaves + 1.3 && inner(wall) > 5) gable(wall, nth === 0);
      else if (level && !isWing(wall)) underLevelRoof(wall, nth === 0);
      else underEaves(wall, nth === 0);
    });
  }
  // dormers, and storeys that stand on a lower part
  for (const wall of walls.filter((w) => w.foot >= 0.6 && inner(w) > 1.3 && w.top - w.foot > 1)) {
    const height = Math.min(kit.room.kind.height, wall.top - wall.foot - 0.55);
    if (height < 0.5) continue;
    const width = inner(wall) < 1.9 ? Math.min(0.9, inner(wall) - 0.5) : kit.room.kind.width;
    const plan = { ...kit.room, kind: { ...kit.room.kind, width, height } };
    const n = Math.min(3, Math.max(1, Math.floor(inner(wall) / (width + 1.1))));
    const low = wall.top - 0.35 - height > wall.foot + 1.1 ? wall.foot + 0.9 : wall.top - 0.3 - height;
    for (const u of spread(wall.from, wall.to, n)) wishes.push({ wall, u, row: 1, low, plan, rank: 0.35, loose: true });
  }

  const roofAt = roofOver(b.roofs);
  const taken: (Omit<Wish, 'rank'>)[] = [];
  const windows: WindowSpot[] = [];
  const add = (w: Omit<Wish, 'rank'>) => {
    taken.push(w);
    const { kind, garage } = w.plan;
    // a garage door stands on the ground, the rest on their storey's floor
    const up = w.loose ? 0 : kind.sill + kind.height / 2 - MIDDLE - (garage ? floor : 0);
    windows.push({ ...spot(w.wall, w.u, w.low + w.plan.kind.height / 2), lit: false, ground: w.row === 0, own: kind, plan: { ...w.plan, up } });
  };
  /** Puts it there or a little aside; false where the wall has no room. */
  function put(w: Omit<Wish, 'rank'>, around = 0.3, doors: readonly DoorSpot[] = entrance ? [entrance] : []): boolean {
    const { wall, low, plan: { kind } } = w;
    for (const d of [0, 0.15, -0.15, 0.3, -0.3, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1]) {
      const u = w.u + d;
      if (!whole(wall, u, kind.width / 2 + around, low, low + kind.height + 0.15) || overDoor(doors, wall, u, low - floor, kind)) continue;
      if (taken.some((t) => t.wall === wall && Math.abs(t.u - u) < (t.plan.kind.width + kind.width) / 2 + 0.4
        && Math.abs(t.low + t.plan.kind.height / 2 - low - kind.height / 2) < (t.plan.kind.height + kind.height) / 2 + 0.25)) continue;
      // partly behind the slope of a roof before it
      const hidden = [-1, 0, 1].some((i) => {
        const s = spot(wall, u + (i * kind.width) / 2, low);
        return roofAt(s.x + s.nx * 0.7, s.z + s.nz * 0.7).some((y) => y > low - 0.1 && y < low + kind.height - 0.2);
      });
      if (hidden) continue;
      add({ ...w, u });
      return true;
    }
    return false;
  }

  if (car) add(car);
  const net = home.net ?? base * 0.7 * floors;
  // a room has about two, and a large house with few rooms has large rooms
  // and a long low one has them all the way along, whatever the register says of its rooms
  const around = grounded.reduce((sum, w) => sum + inner(w), 0);
  const most = Math.round(Math.max(1.9 * ((home.rooms ?? net / 28) + 1), net / 13, (around - 20) / 3));
  const putOr = (w: Omit<Wish, 'rank'>): boolean => put(w)
    || (w.plan === kit.big && put({ ...w, plan: kit.room, low: floor + kit.room.kind.sill }))
    // low eaves: nearer the floor
    || [0.2, 0.4, 0.6].some((down) => put({ ...w, low: w.low - down }, 0.2));
  wishes.sort((p, q) => p.rank - q.rank);
  const rest = wishes.splice(0).filter((w) => {
    if (w.rank >= EXTRA && windows.length >= most) return true;
    putOr(w);
    return false;
  });
  // where there were not rooms enough for a whole row, what there is of it has all of the wall and not one end
  for (const along of new Set(rest.map((w) => w.along))) {
    if (!along) continue;
    const was = [[...taken], [...windows]] as const;
    const had = taken.filter((t) => t.along === along).sort((p, q) => p.u - q.u);
    for (const t of had) {
      const at = taken.indexOf(t);
      taken.splice(at, 1);
      windows.splice(at, 1);
    }
    const ground = had.filter((t) => t.row === 0);
    const cut = (row: number) => rest.some((w) => w.along === along && w.row === row);
    const us = cut(0) ? spread(along.from, along.to, ground.length) : ground.map((t) => t.u);
    const back = (t: Omit<Wish, 'rank'>, u = t.u) => put({ ...t, u }, 0.2) || putOr({ ...t, u }) || putOr(t);
    const all = ground.every((t, i) => back(t, us[i])) && Array.from({ length: under - 1 }, (_, i) => i + 1).every((row) => {
      // the upper ones stand over some of the lower, as far apart
      const over = had.filter((t) => t.row === row);
      return over.every((t, i) => back(t, cut(0) || cut(row) ? us[Math.floor(((i + 0.5) * us.length) / over.length)] : t.u));
    });
    if (all) continue;
    taken.splice(0, Infinity, ...was[0]);
    windows.splice(0, Infinity, ...was[1]);
  }
  // a high plinth has the cellar's windows in it, under the ones over it
  if (floor > 0.6) {
    const low = floor - 0.5;
    for (const t of [...taken]) if (t.row === 0 && !t.plan.fixed && whole(t.wall, t.u, 0.5, low, low + 0.4)) add({ ...t, low, plan: CELLAR, loose: true });
  }
  // what is in the door's place once somebody has moved it
  if (entrance) put({ wall: entrance.wall, u: entrance.u, low: floor + kit.room.kind.sill, plan: kit.room, row: 0 }, 0.2, []);
  return { type, windows, kind: WINDOWS[MORE[type]] ?? USUAL, floor, storey };
}

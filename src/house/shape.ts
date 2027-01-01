// What the state's shape of a house does not have, thought out from it: windows, a door, a chimney,
// snow on the roof. Everything is in the building's own metres, and the same every time.
import type { TileBuilding } from '../state/types.ts';
import type { HouseFacts } from './register.ts';
import { seeded } from './random.ts';

type Point = readonly [number, number];
type Triangle = readonly [Point, Point, Point];
export type Nine = [number, number, number, number, number, number, number, number, number];

/** A flat piece of wall; `u` runs along it to the right for someone who looks at it from outside. */
export interface Wall {
  nx: number;
  nz: number;
  off: number;
  tris: Triangle[];
  from: number;
  to: number;
  top: number;
  /** where it starts: the ground, or the roof that a dormer stands on */
  foot: number;
}

export interface OnWall {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}

/** What a window is in a facade (facade.ts) before anyone changes it. */
export interface Planned {
  kind: WindowKind;
  /** the place in `WINDOWS` of the kind that it looks like, -1 for none */
  like: number;
  /** how much higher its middle is than an ordinary window's there; that one it is kept as, and gives way to when it gets another kind */
  up: number;
  /** a cellar's, a staircase's, a small one or a garage door: it stays when all windows get another kind */
  fixed?: true;
  garage?: true;
}

export interface WindowSpot extends OnWall {
  lit: boolean;
  /** on the lowest storey, where the light falls on the snow outside */
  ground: boolean;
  /** its kind where that is not the house's common one */
  own?: WindowKind;
  plan?: Planned;
}

/** Places in the globe's lists of walls, windows, doors and door colours; null where nobody has chosen. */
export interface Style {
  wall: number | null;
  panes: number | null;
  door: number | null;
  paint: number | null;
  /** the colour of the window frames, the corners, the posts and what is round the door */
  frame: number | null;
}

/** A door beside the front door, with its places in the lists of doors and door colours. */
export interface MoreDoor extends OnWall {
  kind: number;
  paint: number;
}

/** A window of another kind than the rest. */
export interface OwnPane extends OnWall {
  kind: number;
}

/** What someone has put right by hand, where it stands in the house's own metres. */
export interface Changes {
  /** the front door; its kind and its colour are the style's */
  door: OnWall | null;
  doors: readonly MoreDoor[];
  /** windows taken away */
  gone: readonly OnWall[];
  added: readonly OnWall[];
  /** the parts under a lower roof that have no walls, each by a point under it; null where nobody has said */
  open: readonly Pick<OnWall, 'x' | 'z'>[] | null;
  panes: readonly OwnPane[];
  style: Style;
}

export const NO_CHANGES: Changes = { door: null, doors: [], gone: [], added: [], open: null, panes: [], style: { wall: null, panes: null, door: null, paint: null, frame: null } };

export interface DoorSpot extends OnWall {
  wall: Wall;
  u: number;
  width: number;
}

export type Segment = readonly [number, number, number, number, number, number];

/** A kind of window, metres. */
export interface WindowKind {
  width: number;
  height: number;
  sill: number;
  /** from one window's middle to the next */
  step: number;
  /** where its bars stand, from the middle, as shares of the width and the height */
  posts: readonly number[];
  rails: readonly number[];
  /** it stands on the floor, lower than the others, and side by side with its like */
  floor?: true;
}

/** What a hand can put right, in the house's own metres. */
export interface Fittings {
  walls: Wall[];
  /** the front door, then the ones of `Changes.doors`; null for one that the house has no room for */
  doors: readonly (DoorSpot | null)[];
  windows: WindowSpot[];
  storey: number;
  kind: WindowKind;
  /** how high the lowest floor is over the ground, where it is known to be; else windows are measured from the ground */
  floor?: number;
  /** all windows of its facade, those that are taken away too */
  planned?: readonly WindowSpot[];
}

/** Wall that a window needs around it, beside and above. */
const AROUND = { side: 0.45, top: 0.3 };
/** Two lights and one across above them: the usual window, also where the year is not known. */
export const USUAL: WindowKind = { width: 1.05, height: 1.35, sill: 0.95, step: 2.5, posts: [0], rails: [0.165] };
/** Tall, with six panes. */
const SIX: WindowKind = { width: 0.98, height: 1.5, sill: 0.85, step: 2.5, posts: [0], rails: [0.17, -0.17] };
/** Wide, a big light and a narrow one that opens. */
const WIDE: WindowKind = { width: 1.8, height: 1.35, sill: 0.95, step: 3.2, posts: [0.18], rails: [] };
/** One large pane. */
const PLAIN: WindowKind = { width: 1.4, height: 1.55, sill: 0.8, step: 2.9, posts: [], rails: [] };

/** Small, of a farmhouse. */
const SMALL: WindowKind = { width: 0.85, height: 1, sill: 1.1, step: 2.5, posts: [0], rails: [0] };
/** A living room's, one light nearly as wide as two of the others. */
const LARGE: WindowKind = { width: 2.6, height: 1.75, sill: 0.75, step: 4, posts: [], rails: [] };
/** Glass from the floor up, two lights: a terrace door, or several in a row for a glazed terrace. */
const GLASS: WindowKind = { width: 3.2, height: 2.2, sill: 0.1, step: 4, posts: [0], rails: [], floor: true };

/** All kinds. A link to a globe holds a place in this list, so a new one goes to the end. */
export const WINDOWS: readonly WindowKind[] = [SIX, USUAL, WIDE, PLAIN, SMALL, LARGE, GLASS];

/** The windows that houses got in the year when this one was taken into use. */
export function windowKind(year: number | null): WindowKind {
  if (year === null) return USUAL;
  return year < 1945 ? SIX : year < 1963 ? USUAL : year < 1992 ? WIDE : PLAIN;
}

const DOOR = { width: 1.1, height: 2.15 };

export function nines(a: readonly number[]): Nine[] {
  const out: Nine[] = [];
  for (let i = 0; i + 8 < a.length; i += 9) out.push(a.slice(i, i + 9) as Nine);
  return out;
}

/** Whether nearly all of the roof rises no more than one in seven. Measured roofs have steep slivers at their edges. */
export function isLevel(roofs: readonly number[]): boolean {
  let [whole, level] = [0, 0];
  for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of nines(roofs)) {
    const [ux, uy, uz, vx, vy, vz] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
    const plan = Math.abs(uz * vx - ux * vz);
    whole += plan;
    if (Math.hypot(uy * vz - uz * vy, ux * vy - uy * vx) <= plan / 7) level += plan;
  }
  return level > 0.8 * whole;
}

/** The way out of a wall triangle, level; null for one that has no size. */
export function outOf(v: Nine): [number, number] | null {
  const [ux, uy, uz, wx, wy, wz] = [v[3] - v[0], v[4] - v[1], v[5] - v[2], v[6] - v[0], v[7] - v[1], v[8] - v[2]];
  const [nx, nz] = [uy * wz - uz * wy, ux * wy - uy * wx];
  const len = Math.hypot(nx, nz);
  return len < 1e-4 ? null : [nx / len, nz / len];
}

export function wallsOf(b: Pick<TileBuilding, 'walls'>): Wall[] {
  const walls: Wall[] = [];
  for (const v of nines(b.walls)) {
    const n = outOf(v);
    if (!n) continue;
    // the same wall when it looks the same way and all of the triangle lies on it, within the data's few centimetres
    const lies = (w: Wall) =>
      w.nx * n[0] + w.nz * n[1] > 0.99 && ([0, 3, 6] as const).every((k) => Math.abs(v[k] * w.nx + (v[k + 2] ?? 0) * w.nz - w.off) < 0.05);
    let wall = walls.find(lies);
    if (!wall) {
      wall = { nx: n[0], nz: n[1], off: v[0] * n[0] + v[2] * n[1], tris: [], from: Infinity, to: -Infinity, top: 0, foot: Infinity };
      walls.push(wall);
    }
    const { nx, nz } = wall;
    const at = (x: number, y: number, z: number): Point => [x * nz - z * nx, y];
    const t: Triangle = [at(v[0], v[1], v[2]), at(v[3], v[4], v[5]), at(v[6], v[7], v[8])];
    wall.tris.push(t);
    wall.from = Math.min(wall.from, t[0][0], t[1][0], t[2][0]);
    wall.to = Math.max(wall.to, t[0][0], t[1][0], t[2][0]);
    wall.top = Math.max(wall.top, t[0][1], t[1][1], t[2][1]);
    wall.foot = Math.min(wall.foot, t[0][1], t[1][1], t[2][1]);
  }
  return walls;
}

export function spot(w: Wall, u: number, y: number): OnWall {
  return { x: w.off * w.nx + u * w.nz, y, z: w.off * w.nz - u * w.nx, nx: w.nx, nz: w.nz };
}

function covers(w: Wall, [px, py]: Point): boolean {
  return w.tris.some(([a, b, c]) => {
    const side = (p: Point, q: Point) => (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
    const d = [side(a, b), side(b, c), side(c, a)];
    return d.every((v) => v >= -1e-6) || d.every((v) => v <= 1e-6);
  });
}

/** Whether all of an opening is on the wall: `half` to each side of `u`, from `low` to `high`. */
export function whole(w: Wall, u: number, half: number, low: number, high: number): boolean {
  return [-1, 0, 1].every((i) => covers(w, [u + i * half, low]) && covers(w, [u + i * half, high]));
}

/** How high the walls are at their ends, the long ones counting more: the eaves of the house. */
export function eavesOf(walls: readonly Wall[]): number {
  let [sum, weight] = [0, 0];
  for (const w of walls) {
    const len = w.to - w.from;
    if (len < 2) continue;
    const end = (u: number) => Math.max(...w.tris.flat().filter((p) => Math.abs(p[0] - u) < 0.3).map((p) => p[1]));
    sum += Math.min(end(w.from), end(w.to)) * len;
    weight += len;
  }
  return weight === 0 ? 3 : sum / weight;
}

/** Metres from floor to floor: the register's storeys under the eaves, else what is usual. A one-storey
 * house often has rooms under its roof too, so low houses keep to ordinary heights. */
export function storeyOf(eaves: number, floors: number | null): number {
  if (!floors) return 2.9;
  return Math.min(eaves < 8 ? 3.1 : 4.6, Math.max(2.6, eaves / floors));
}

/** A small room built out from a longer wall, which old houses have in front of their door. */
export function isPorch(w: Wall, walls: readonly Wall[]): boolean {
  const wide = w.to - w.from;
  if (wide < 1.6 || wide > 5.6 || w.foot > 0.5) return false;
  // the wall behind it is often in two pieces, one on each side of it
  const back = walls.filter((o) => o.nx * w.nx + o.nz * w.nz > 0.99 && w.off - o.off > 1 && w.off - o.off < 4.5);
  const [from, to] = [Math.min(...back.map((o) => o.from)), Math.max(...back.map((o) => o.to))];
  return to - from > 2.2 * wide && w.from > from - 0.3 && w.to < to + 0.3;
}

/** Metres of wall between two doors, for their steps and lamps. */
const BETWEEN = 0.8;
/** From the middle of a usual door to the middle of the next. */
export const DOOR_STEP = DOOR.width + BETWEEN;
/** Metres that a door's step reaches out. */
const STEP = 1.1;
/** What two places may come nearer each other by when a link has rounded them to a decimetre. */
const ROUNDED = 0.15;
/** Whether a door there would run into one of these, by the ground that each one's step and lamp take, on whichever wall they are. */
function meets(doors: readonly DoorSpot[], wall: Wall, u: number, width: number, slack = 1e-6): boolean {
  const door = { ...spot(wall, u, 0), width };
  return doors.some((d) => {
    const [dx, dz] = [d.x - door.x + ((d.nx - door.nx) * STEP) / 2, d.z - door.z + ((d.nz - door.nz) * STEP) / 2];
    // apart when a line along a side of either has them on its two sides
    return [door, d].flatMap(({ nx, nz }) => [[nx, nz], [nz, -nx]] as const).every(([ax, az]) => {
      const half = (o: Pick<DoorSpot, 'nx' | 'nz' | 'width'>) =>
        (Math.abs(ax * o.nx + az * o.nz) * STEP + Math.abs(ax * o.nz - az * o.nx) * (o.width + BETWEEN)) / 2;
      return Math.abs(dx * ax + dz * az) < half(door) + half(d) - slack;
    });
  });
}

/** The front door: in the porch, whether the viewer sees it or not, else on the longest wall that is seen well, as near its middle as it goes. */
export function doorOf(walls: readonly Wall[], viewX: number, viewZ: number, others: readonly DoorSpot[] = []): DoorSpot | null {
  const seen = walls
    .map((wall) => ({ wall, porch: isPorch(wall, walls), score: (wall.to - wall.from) * (wall.nx * viewX + wall.nz * viewZ) }))
    .filter(({ wall, porch, score }) => porch || (score > 1.2 && wall.to - wall.from > 2.4))
    .sort((a, b) => Number(b.porch) - Number(a.porch) || b.score - a.score);
  for (const { wall } of seen) {
    const door = nearMiddle(wall, others);
    if (door) return door;
  }
  return null;
}

/** A door as near to the wall's middle, or to `u0` on it, as it goes. */
function nearMiddle(wall: Wall, others: readonly DoorSpot[], free: (u: number) => boolean = () => true, u0?: number): DoorSpot | null {
  const middle = u0 ?? (wall.from + wall.to) / 2;
  const reach = Math.max(0, (u0 === undefined ? (wall.to - wall.from) / 2 : Math.max(wall.to - u0, u0 - wall.from)) - DOOR.width);
  for (let d = 0; d <= reach; d += 0.4) {
    for (const u of [middle + d, middle - d]) {
      if (!meets(others, wall, u, DOOR.width) && whole(wall, u, DOOR.width / 2 + 0.2, 0.35, DOOR.height + 0.25) && free(u)) return { ...spot(wall, u, 0), wall, u, width: DOOR.width };
    }
  }
  return null;
}

/** The front door on the side that looks this way: in its porch, else on its longest wall. Of a home in a row, `within` its
 * part of that side, in a porch there or else on the wall where it comes nearest to the `middle` of that, and clear of the `others`. */
export function doorOn(
  walls: readonly Wall[], [x, z]: readonly [number, number],
  { others = [], within = () => true, middle }: { others?: readonly DoorSpot[]; within?: (spot: OnWall) => boolean; middle?: number } = {},
): DoorSpot | null {
  const there = walls
    .filter((w) => w.nx * x + w.nz * z > 0.94 && w.foot < 0.5)
    .map((wall) => ({ wall, porch: isPorch(wall, walls) }))
    .filter(({ wall, porch }) => porch || wall.to - wall.from > 2.4)
    .sort((a, b) => Number(b.porch) - Number(a.porch) || (b.wall.to - b.wall.from) - (a.wall.to - a.wall.from));
  let best: { door: DoorSpot; porch: boolean; off: number } | null = null;
  for (const { wall, porch } of there) {
    if (best?.porch && !porch) break;
    // nor is it half behind a room beside it
    const door = nearMiddle(wall, others, (u) => within(spot(wall, u, 0)) && [-0.5, 0, 0.5].every((k) => opens(walls, wall, u + k * DOOR.width)), porch ? undefined : middle);
    if (!door) continue;
    if (middle === undefined) return door;
    const off = Math.abs(door.u - middle);
    if (!best || off < best.off - 1e-6) best = { door, porch, off };
  }
  return best?.door ?? null;
}

/** The wall a touched or remembered spot is on, and where along it. */
function under(walls: readonly Wall[], t: OnWall): { wall: Wall; u: number } | null {
  let best: { wall: Wall; u: number } | null = null;
  let nearest = 0.3;
  for (const wall of walls) {
    if (wall.nx * t.nx + wall.nz * t.nz < 0.94) continue;
    const u = t.x * wall.nz - t.z * wall.nx;
    const off = Math.abs(t.x * wall.nx + t.z * wall.nz - wall.off) + Math.max(0, wall.from - u, u - wall.to);
    if (off < nearest) [best, nearest] = [{ wall, u }, off];
  }
  return best;
}

/** 0, then further and further to both sides. */
function* aside(reach: number): Generator<number> {
  yield 0;
  for (let d = 0.1; d <= reach; d += 0.1) {
    yield d;
    yield -d;
  }
}

/** Metres before a door that no other wall of the house may stand in, as in a narrow inner corner. */
const STEP_OUT = 1.6;

function opens(walls: readonly Wall[], wall: Wall, u: number): boolean {
  const out = spot(wall, u, 1);
  return walls.every((o) => {
    const towards = o.nx * wall.nx + o.nz * wall.nz;
    if (Math.abs(towards) < 0.1) return true;
    // how far along the way out the other wall's plane is
    const far = (o.off - out.x * o.nx - out.z * o.nz) / towards;
    if (far < 0.05 || far > STEP_OUT) return true;
    const [x, z] = [out.x + wall.nx * far, out.z + wall.nz * far];
    return !covers(o, [x * o.nz - z * o.nx, 1]);
  });
}

/** A door as near to a touched spot as that wall has room for it beside the `others`, or a little less for one that `stands` there already. */
export function doorAt(walls: readonly Wall[], t: OnWall, width = DOOR.width, others: readonly DoorSpot[] = [], stands = false): DoorSpot | null {
  const at = under(walls, t);
  if (!at || at.wall.foot > 0.5) return null;
  for (const d of aside(1.6)) {
    const u = at.u + d;
    if (!meets(others, at.wall, u, width, stands ? ROUNDED : undefined) && whole(at.wall, u, width / 2 + 0.12, 0.35, DOOR.height + 0.15) && opens(walls, at.wall, u)) return { ...spot(at.wall, u, 0), wall: at.wall, u, width };
  }
  return null;
}

/** Whether two spots are on the same wall and this near each other, along it and up. */
export const same = (a: OnWall, b: OnWall, wide: number, high: number) =>
  a.nx * b.nx + a.nz * b.nz > 0.94 && Math.hypot(a.x - b.x, a.z - b.z) < wide && Math.abs(a.y - b.y) < high;

/** The front door of a house that has no other: where a hand has put it, else where one would be. */
export const frontDoor = (walls: readonly Wall[], chosen: OnWall | null, viewX: number, viewZ: number): DoorSpot | null =>
  doorsOf(walls, { door: chosen, doors: [] }, viewX, viewZ, [])[0] ?? null;

/** How far a place is out from a door and to its side, metres. */
export function before(door: Pick<OnWall, 'x' | 'z' | 'nx' | 'nz'>, x: number, z: number): { out: number; aside: number } {
  const [dx, dz] = [x - door.x, z - door.z];
  return { out: dx * door.nx + dz * door.nz, aside: Math.abs(dx * door.nz - dz * door.nx) };
}

export const standing = (doors: readonly (DoorSpot | null)[]): DoorSpot[] => doors.filter((d) => d !== null);

/** The front door and the ones beside it, `widths` in the same order. A front door that a hand has put somewhere has
 * its place first, one that nobody has moved keeps out of the others' way. A wide one stays as narrow as others where
 * there is no room for it. */
export function doorsOf(walls: readonly Wall[], { door, doors }: Pick<Changes, 'door' | 'doors'>, viewX: number, viewZ: number, widths: readonly number[]): (DoorSpot | null)[] {
  const own = door && doorAt(walls, door);
  const more: (DoorSpot | null)[] = [];
  for (const d of doors) more.push(doorAt(walls, d, DOOR.width, standing([own, ...more]), true));
  const all = [own ?? doorOf(walls, viewX, viewZ, standing(more)), ...more];
  all.forEach((d, i) => {
    const width = widths[i] ?? DOOR.width;
    if (d && width > d.width) all[i] = doorAt([d.wall], d, width, standing(all.filter((o) => o !== d)), true) ?? d;
  });
  return all;
}

/** The window a touch is on. */
export function touched<T extends OnWall>(windows: readonly T[], t: OnWall, kind: WindowKind): T | null {
  return windows.find((w) => {
    const { width, height } = kindOf(w, kind);
    return same(w, t, width / 2 + 0.2, height / 2 + 0.2);
  }) ?? null;
}
const kindOf = (w: OnWall & { own?: WindowKind }, common: WindowKind): WindowKind => w.own ?? common;
/** Whether two are one kind: a page may pass its own copy with another step. */
export const alike = (a: WindowKind, b: WindowKind) => a.width === b.width && a.height === b.height && a.sill === b.sill;

/** The middle of every kind that does not stand on the floor is within 3 cm of this, over its storey's floor. */
export const MIDDLE = 1.6;
/** How much lower one on the floor has its middle. What is kept of a window, as gone, added or of its own kind, is always as
 * high as an ordinary one, so that it is found whatever its kind is then. */
export const lowered = (kind: WindowKind) => (kind.floor ? kind.sill + kind.height / 2 - MIDDLE : 0);
type Dressed = OnWall & Pick<WindowSpot, 'own' | 'plan'>;
/** How much higher than an ordinary one this window stands when it is of that kind. */
const raised = ({ plan }: Pick<WindowSpot, 'plan'>, kind: WindowKind) => (plan && kind === plan.kind ? plan.up : lowered(kind));
/** Where a window is kept: as high as an ordinary one. */
export const ordinary = (w: Dressed, common: WindowKind): OnWall => ({ x: w.x, y: w.y - raised(w, kindOf(w, common)), z: w.z, nx: w.nx, nz: w.nz });
/** Where it is looked for by what was kept of it. */
export const keptAs = (w: Dressed, common: WindowKind): OnWall => (w.plan ? ordinary(w, common) : w);
/** The window as high as one of this kind stands. */
export function seated<T extends Dressed>(window: T, common: WindowKind, kind: WindowKind): T {
  const up = raised(window, kind) - raised(window, kindOf(window, common));
  return up ? { ...window, y: window.y + up } : window;
}
/** Wall between two windows; those on the floor stand frame to frame. */
const between = (a: WindowKind, b: WindowKind) => (a.floor && b.floor ? 0.15 : 0.35);

/** Metres more beside a door for a new window than for one that is there, since a link moves it by up to this much. */
const ROUNDING = 0.1;
export const overDoor = (doors: readonly DoorSpot[], wall: Wall, u: number, low: number, kind: WindowKind, slack = 0) =>
  low < DOOR.height + 0.3 && doors.some((d) => d.wall === wall && Math.abs(u - d.u) < (d.width + kind.width) / 2 + 0.35 - slack);

/** Whether `windowsOf` would leave out a window of the common kind that is added here, for this one that is there. */
const hides = (w: WindowSpot, place: OnWall, common: WindowKind) =>
  same({ ...w, y: ordinary(w, common).y + lowered(common) }, place, common.width + 0.15, common.height + 0.1);

/** A new window by a touched spot, on the height of its storey's other windows; null where none has room. */
export function windowAt({ walls, windows, storey, doors, kind, floor = 0, planned }: Fittings, t: OnWall): OnWall | null {
  const taken = standing(doors);
  // the windows of a facade stand far apart, and one more between them is for the one who knows the house
  const gap = planned ? 0.25 : 0.5;
  const at = under(walls, t);
  if (!at) return null;
  const { wall } = at;
  const rows = Array.from({ length: 12 }, (_, row) => floor + row * storey + kind.sill + kind.height / 2);
  // and as touched, for a dormer or a gable's top that the storeys miss
  // at a decimetre, as a link keeps it
  const heights = [...rows.sort((a, b) => Math.abs(a - t.y) - Math.abs(b - t.y)).filter((y) => Math.abs(y - t.y) < storey / 2 + 0.1), Math.round(t.y * 10) / 10];
  for (const y of heights) {
    for (const d of aside(0.8)) {
      const [u, low] = [at.u + d, y - kind.height / 2];
      if (!whole(wall, u, kind.width / 2 + 0.2, low, low + kind.height + 0.15) || overDoor(taken, wall, u, low - floor, kind, -ROUNDING)) continue;
      const place = spot(wall, u, y);
      const meets = (w: WindowSpot) => {
        const by = kindOf(w, kind);
        return same(w, place, (kind.width + by.width) / 2 + gap, (kind.height + by.height) / 2 + 0.4);
      };
      if (!windows.some((w) => meets(w) || hides(w, place, kind))) return place;
    }
  }
  return null;
}

/** Whether a window of the house can be of this kind where it stands: the wall reaches round it, and no door or other window is
 * in its way. `window` is one of `windows`, or a place for another. One that `stands` so already may be a little nearer, since a link keeps decimetres. */
export function fitsKind(
  { walls, windows, doors, kind: common, floor = 0 }: { walls: readonly Wall[]; windows: readonly WindowSpot[]; doors: Fittings['doors']; kind: WindowKind; floor?: number }, window: Dressed, kind: WindowKind,
  stands = false,
): boolean {
  const at = under(walls, window);
  if (!at) return false;
  const [to, slack] = [seated(window, common, kind), stands ? ROUNDED : 0];
  const low = to.y - kind.height / 2;
  const side = kind.width / 2 + 0.1 - slack;
  if (!whole(at.wall, at.u, side, low, low + kind.height + 0.1 - slack) || overDoor(standing(doors), at.wall, at.u, low - floor, kind, stands ? slack : -ROUNDING)) return false;
  return !windows.some((w) => {
    const by = kindOf(w, common);
    // the house's own rows may stand nearer than a hand puts them
    const gap = !w.own && alike(kind, common) ? 0.05 : between(kind, by) - slack;
    return w !== window && same(w, to, (kind.width + by.width) / 2 + gap, (kind.height + by.height) / 2 + (w.plan ? 0.2 : 0.3) - slack);
  });
}

/** The place nearest to this window's where one of this kind has room without it, as high as an ordinary one. */
export function roomFor(house: Fittings, window: WindowSpot, kind: WindowKind, reach: number): OnWall | null {
  const on = under(house.walls, window);
  if (!on) return null;
  const rest = { ...house, windows: house.windows.filter((w) => w !== window) };
  const { y } = ordinary(window, house.kind);
  for (const d of aside(reach)) {
    const place = spot(on.wall, on.u + d, y);
    const seen = { ...place, y: y + lowered(house.kind) };
    // it is an added window of the common kind first
    if (fitsKind(rest, seen, kind) && fitsKind(rest, seen, house.kind) && !rest.windows.some((w) => hides(w, seen, house.kind))) return place;
  }
  return null;
}
/** Makes a window of this kind. */
function dress(w: WindowSpot, common: WindowKind, kind: WindowKind): WindowSpot {
  w.y = seated(w, common, kind).y;
  if (alike(kind, common) && kind !== w.plan?.kind) delete w.own;
  else w.own = kind;
  return w;
}
/** How near a remembered window is to the one that is meant, metres. */
const NEAR = 0.6;

/** Rows of windows by storey, only where the whole window is on the wall, none over a door; then what was changed by hand.
 * `was` are the walls before a part was opened: what is left of them keeps its windows where they were. */
export function windowsOf(
  b: Pick<TileBuilding, 'etak' | 'tyyp' | 'roofs'>, walls: readonly Wall[], storey: number, doors: readonly DoorSpot[], kind = USUAL, changes: Pick<Changes, 'gone' | 'added'> & Partial<Pick<Changes, 'panes'>> = NO_CHANGES,
  was: readonly Wall[] = walls,
): WindowSpot[] {
  const roofAt = roofOver(b.roofs);
  const spots: WindowSpot[] = [];
  /** The rows of `w`, on what there is of it now. */
  const rows = (w: Wall, now: Wall | undefined, random: () => number) => {
    const columns = Math.floor((w.to - w.from - 0.6) / kind.step);
    // over a lower roof the windows go by that roof, not by the storeys
    const up = w.foot > 1.5 ? w.foot + Math.min(0, w.top - w.foot - kind.height - AROUND.top - 0.1 - kind.sill) : 0;
    // the columns are the year's, so a kind that is wider than they are apart leaves out every other one
    const crowded = kind.width + 0.1 > (w.to - w.from) / columns;
    for (let row = 0; up + row * storey + kind.sill + kind.height < w.top; row++) {
      let end = -Infinity;
      for (let col = 0; col < columns; col++) {
        const u = w.from + ((w.to - w.from) * (col + 0.5)) / columns;
        const low = up + row * storey + kind.sill;
        const lit = random() < (b.tyyp === 10 ? 0.62 : 0.12);
        if (!now || overDoor(doors, now, u, low, kind)) continue;
        if (!whole(now, u, kind.width / 2 + AROUND.side, low, low + kind.height + AROUND.top)) continue;
        // a dormer's side is partly behind the slope it stands on; looked for past the wall's own eaves
        const behind = [-1, 0, 1].some((i) => {
          const at = spot(w, u + (i * kind.width) / 2, low);
          return roofAt(at.x + at.nx * 0.7, at.z + at.nz * 0.7).some((y) => y > low - 0.1 && y < low + kind.height - 0.2);
        });
        if (behind) continue;
        if (crowded && u - kind.width / 2 < end + 0.1) continue;
        end = u + kind.width / 2;
        const place = spot(w, u, low + kind.height / 2);
        if (changes.gone.some((g) => same(g, place, 0.6, 0.6))) continue;
        spots.push({ ...place, lit, ground: row === 0 && up === 0 });
      }
    }
  };
  const left = new Set(walls);
  const random = seeded(b.etak);
  for (const w of was) {
    const now = was === walls ? w : walls.find((o) => o.nx * w.nx + o.nz * w.nz > 0.99 && Math.abs(o.off - w.off) < 0.06 && Math.abs(o.foot - w.foot) < 0.5);
    if (now) left.delete(now);
    rows(w, now, random);
  }
  for (const w of left) rows(w, w, seeded(`${b.etak} open`));
  return putRight(spots, { walls, doors, kind }, changes);
}

/** The windows of a facade that no door stands in the way of, with what was changed by hand. `walls` are the ones the doors are on. */
export function arranged(
  { windows, floor }: { windows: readonly WindowSpot[]; floor: number }, walls: readonly Wall[], doors: readonly DoorSpot[], kind: WindowKind, changes: Pick<Changes, 'gone' | 'added' | 'panes'>,
): WindowSpot[] {
  /** As near to a door as `fitsKind` lets one that stands be. */
  const clear = (w: WindowSpot, own = kindOf(w, kind)) => {
    const at = under(walls, w);
    return at !== null && !overDoor(doors, at.wall, at.u, seated(w, kind, own).y - own.height / 2 - floor, own, ROUNDED);
  };
  const spots = windows.filter((w) => {
    const place = ordinary(w, kind);
    if (changes.gone.some((g) => same(g, place, NEAR, NEAR))) return false;
    // a smaller kind may have room beside a door where the planned one has none
    const asked = WINDOWS[changes.panes.findLast((p) => same(p, place, NEAR, NEAR))?.kind ?? -1];
    return clear(w) || (asked !== undefined && clear(w, asked));
  }).map((w) => ({ ...w }));
  return putRight(spots, { walls, doors, kind, floor }, changes).filter((w) => !w.plan || clear(w));
}

/** Puts the added windows among the house's own, `spots`, and gives those their kinds that have one. */
function putRight(
  spots: WindowSpot[], { walls, doors, kind, floor = 0 }: { walls: readonly Wall[]; doors: readonly DoorSpot[]; kind: WindowKind; floor?: number }, changes: Pick<Changes, 'added'> & Partial<Pick<Changes, 'panes'>>,
): WindowSpot[] {
  for (const t of changes.added) {
    const at = under(walls, t);
    const y = t.y + lowered(kind);
    const low = y - kind.height / 2;
    // a link may hold what no longer fits
    if (!at || !whole(at.wall, at.u, kind.width / 2 + 0.1, low, low + kind.height) || overDoor(doors, at.wall, at.u, low - floor, kind)) continue;
    const place = spot(at.wall, at.u, y);
    if (!spots.some((w) => same(w, place, kind.width, kind.height))) spots.push({ ...place, lit: true, ground: low < 1.6 });
  }
  // all of them first, since one may have room only because of another's kind; a later one for the same window counts
  const own = new Map<WindowSpot, Pick<WindowSpot, 'y' | 'own'>>();
  for (const p of changes.panes ?? []) {
    const to = WINDOWS[p.kind];
    const w = spots.find((s) => same(keptAs(s, kind), p, NEAR, NEAR));
    if (!w || !to) continue;
    if (!own.has(w)) own.set(w, { y: w.y, own: w.own });
    // the kind that it was planned as is its own size of that
    dress(w, kind, w.plan?.like === p.kind ? w.plan.kind : to);
  }
  // one that has no room for its kind is as it was
  for (const [w, was] of own) {
    const now = w.own ?? (w.plan && kind);
    if (!now || fitsKind({ walls, windows: spots, doors, kind, floor }, w, now, true)) continue;
    w.y = was.y;
    if (was.own) w.own = was.own;
    else delete w.own;
  }
  // one that was put beside a planned window while that was smaller has no place when it is not
  return spots.filter((w) => w.plan || !spots.some((o) => {
    const [a, b] = [kindOf(w, kind), kindOf(o, kind)];
    return o.plan && same(w, o, (a.width + b.width) / 2, (a.height + b.height) / 2);
  }));
}

/** The boards on the corners of a wooden house: a foot on the ground and a height, one per wall end. */
export function cornersOf(walls: readonly Wall[]): (OnWall & { height: number })[] {
  return walls.flatMap((w) =>
    w.to - w.from < 1.2
      ? []
      : ([[w.from, 1], [w.to, -1]] as const).flatMap(([end, inward]) => {
          // the data cuts one side of a house in two where the roof turns
          const here = spot(w, end, 0);
          const goesOn = walls.some((o) => o !== w && o.nx * w.nx + o.nz * w.nz > 0.95 && [o.from, o.to].some((e) => {
            const there = spot(o, e, 0);
            return Math.hypot(there.x - here.x, there.z - here.z) < 0.2;
          }));
          if (goesOn) return [];
          const height = Math.max(...w.tris.flat().filter((p) => Math.abs(p[0] - end) < 0.05).map((p) => p[1]));
          const u = end + inward * 0.08;
          return covers(w, [end + inward * 0.12, 0.6]) && height > 1.5 ? [{ ...spot(w, u, 0), height }] : [];
        }),
  );
}

/** The roof's outer edges. Its faces meet a few centimetres apart, so an edge with a neighbour is an inner one. */
export function roofEdges(roofs: readonly number[]): Segment[] {
  const edges = nines(roofs).flatMap((t, tri) =>
    ([[0, 3], [3, 6], [6, 0]] as const).map(([a, b]) => ({
      tri,
      s: [t[a], t[a + 1], t[a + 2], t[b], t[b + 1], t[b + 2]] as unknown as Segment,
    })),
  );
  const near = (p: Segment, i: 0 | 3, q: Segment, j: 0 | 3) =>
    Math.hypot(p[i] - q[j], (p[i + 1] ?? 0) - (q[j + 1] ?? 0), (p[i + 2] ?? 0) - (q[j + 2] ?? 0)) < 0.2;
  return edges
    .filter(({ s, tri }) => !edges.some((o) => o.tri !== tri && ((near(s, 0, o.s, 3) && near(s, 3, o.s, 0)) || (near(s, 0, o.s, 0) && near(s, 3, o.s, 3)))))
    .map(({ s }) => s);
}

/** Tells how high the roof is over a point, for every face that is there. */
export function roofOver(roofs: readonly number[]): (x: number, z: number) => number[] {
  const faces = nines(roofs);
  return (x, z) =>
    faces.flatMap((t) => {
      const side = (i: 0 | 3 | 6, j: 0 | 3 | 6) => ((t[j] ?? 0) - (t[i] ?? 0)) * (z - (t[i + 2] ?? 0)) - ((t[j + 2] ?? 0) - (t[i + 2] ?? 0)) * (x - (t[i] ?? 0));
      const [c, a, b] = [side(0, 3), side(3, 6), side(6, 0)];
      const inside = [a, b, c].every((v) => v > 1e-6) || [a, b, c].every((v) => v < -1e-6);
      return inside ? [(a * t[1] + b * t[4] + c * t[7]) / (a + b + c)] : [];
    });
}

/** The part of a roof that reaches out over the walls: a strip along each outer edge, on in the slope of its face.
 * `flatOut` is for level roofs. */
export function overhang(roofs: readonly number[], edges: readonly Segment[], slopeOut: number, flatOut = slopeOut): { tris: number[]; edges: Segment[] } {
  const faces = nines(roofs);
  const tris: number[] = [];
  const outer: Segment[] = [];
  const roofAt = roofOver(roofs);
  const same = (t: Nine, i: 0 | 3 | 6, s: Segment, j: 0 | 3) => t[i] === s[j] && t[i + 1] === s[j + 1] && t[i + 2] === s[j + 2];
  for (const s of edges) {
    for (const t of faces) {
      const corner = ([[0, 3, 6], [3, 6, 0], [6, 0, 3]] as const).find(([i, j]) => same(t, i, s, 0) && same(t, j, s, 3));
      if (!corner) continue;
      // a steep face is a wall of the roof, and nothing hangs over from it
      const [ax, ay, az, bx, by, bz] = [t[3] - t[0], t[4] - t[1], t[5] - t[2], t[6] - t[0], t[7] - t[1], t[8] - t[2]];
      const level = Math.abs(az * bx - ax * bz);
      if (level <= 0.5 * Math.hypot(ay * bz - az * by, level, ax * by - ay * bx)) break;
      const apex = [t[corner[2]], t[corner[2] + 1] ?? 0, t[corner[2] + 2] ?? 0] as const;
      const along = [s[3] - s[0], s[4] - s[1], s[5] - s[2]] as const;
      const len = Math.hypot(...along);
      if (len < 0.3) break;
      const u = along.map((v) => v / len) as [number, number, number];
      const in_ = [apex[0] - s[0], apex[1] - s[1], apex[2] - s[2]] as const;
      const k = in_[0] * u[0] + in_[1] * u[1] + in_[2] * u[2];
      const n = [k * u[0] - in_[0], k * u[1] - in_[1], k * u[2] - in_[2]] as const;
      const reach = Math.hypot(...n);
      if (reach < 0.05) break;
      const slope = n.map((v) => v / reach) as [number, number, number];
      const out = level > 0.97 * Math.hypot(ay * bz - az * by, level, ax * by - ay * bx) ? flatOut : slopeOut;
      const o = slope.map((v) => v * out) as [number, number, number];
      const beyond = (m: number) => roofAt((s[0] + s[3]) / 2 + slope[0] * m, (s[2] + s[5]) / 2 + slope[2] * m);
      // then the edge is a step in the roof and nothing hangs there; or a ridge or a valley whose sides the data
      // leaves up to a metre apart, and the roof goes on at the same height
      if (beyond(0.27).length > 0 || [0.6, 1.2].some((m) => beyond(m).some((y) => Math.abs(y - (s[1] + s[4]) / 2) < 0.6))) break;
// past the corners too, but not over the ridge, where the two sides meet
      const [before, after] = [u[1] < -0.1 ? 0 : out, u[1] > 0.1 ? 0 : out];
      const a = [s[0] - u[0] * before, s[1] - u[1] * before, s[2] - u[2] * before];
      const b = [s[3] + u[0] * after, s[4] + u[1] * after, s[5] + u[2] * after];
      const [p, q] = [a.map((v, i) => v + (o[i] ?? 0)), b.map((v, i) => v + (o[i] ?? 0))];
      tris.push(...a, ...b, ...q, ...a, ...q, ...p);
      outer.push([...p, ...q] as unknown as Segment);
      break;
    }
  }
  return { tris, edges: outer };
}

/** Points along the level outer edges, for lights and icicles. */
export function alongEaves(edges: readonly Segment[], step: number): [number, number, number][] {
  return edges.flatMap(([x1, y1, z1, x2, y2, z2]) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 1.5 || Math.abs(y2 - y1) > 0.08 * len) return [];
    const n = Math.floor(len / step);
    return Array.from({ length: n }, (_, i): [number, number, number] => {
      const k = (i + 0.5) / n;
      return [x1 + (x2 - x1) * k, y1 + (y2 - y1) * k, z1 + (z2 - z1) * k];
    });
  });
}

/** A house of ordinary height: it gets the chimney, the icicles and the lights. */
export const isSmall = (b: Pick<TileBuilding, 'h'>) => b.h <= 13;

/** Where a chimney goes: at the ridge, a little aside from the middle; none where heat comes from the town. */
export function chimneyOf(b: Pick<TileBuilding, 'tyyp' | 'h' | 'roofs' | 'size'>, facts: HouseFacts): [number, number, number] | null {
  if (b.tyyp !== 10 || !isSmall(b) || facts.townHeat) return null;
  const points = nines(b.roofs).flatMap((t) =>
    ([[0, 3], [3, 6], [6, 0]] as const).flatMap(([i, j]) =>
      [0.3, 0.5, 0.7].map((k): [number, number, number] => {
        const mix = (d: 0 | 1 | 2) => (t[i + d] ?? 0) * (1 - k) + (t[j + d] ?? 0) * k;
        return [mix(0), mix(1), mix(2)];
      }),
    ),
  );
  const top = Math.max(...points.map((p) => p[1]));
  const away = b.size[0] * 0.18;
  const ridge = points.filter((p) => p[1] > top - 0.35);
  return ridge.sort((p, q) => Math.hypot(p[0] - away, p[2]) - Math.hypot(q[0] - away, q[2]))[0] ?? null;
}

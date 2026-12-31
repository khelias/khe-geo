// Which side of a house is its front: the one with the front door, guessed from its shape and what lies round it. Nobody
// publishes where doors are, so this is a guess, right for 58 of 100 homes whose door is known (the longest side: 37).
import type { Around, Line, Street } from '../state/around.ts';
import type { TileBuilding } from '../state/types.ts';
import { doorOn, isPorch, isSmall, wallsOf, type DoorSpot, type Wall } from './shape.ts';

/** Quarters of a turn from the side that looks along z: z, x, -z and -x in the house's own metres. */
export type Side = 0 | 1 | 2 | 3;
const SIDES: readonly Side[] = [0, 1, 2, 3];
/** The way that each of them looks, x and z. */
export const WAY = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;

type Point = readonly [number, number];
type Shape = Pick<TileBuilding, 'x' | 'y' | 'northDeg' | 'size' | 'walls'>;

/** What each sign counts, weighed on 107 Estonian homes; all of them are between 0 and 1, the street's from -1. */
const WEIGHT = { street: 0.5, long: 0.3, porch: 0.4, step: 0.6, paved: 1, roadLand: 0.8, gable: -0.7 };
/** Metres by which the nearness of paved ground and of a road's plot fades. */
const FADES = { paved: 8, roadLand: 15 };
/** Smaller ones are sheds. */
const LEAST_M2 = 45;

const turned = (b: Pick<Shape, 'northDeg'>): readonly [number, number] => {
  const turn = (b.northDeg * Math.PI) / 180;
  return [Math.cos(turn), Math.sin(turn)];
};
/** The compass bearing that a side looks to, degrees. */
export function bearingOf(b: Pick<Shape, 'northDeg'>, side: Side): number {
  const [[x, z], [c, s]] = [WAY[side], turned(b)];
  return ((Math.atan2(x * c + z * s, x * s - z * c) * 180) / Math.PI + 360) % 360;
}
/** The side that looks nearest to a bearing. */
export function sideAt(b: Pick<Shape, 'northDeg'>, bearing: number): Side {
  const off = (side: Side) => Math.abs(((bearingOf(b, side) - bearing + 540) % 360) - 180);
  return SIDES.reduce((best, side) => (off(side) < off(best) - 1e-6 ? side : best));
}
/** The side that a wall is on. */
export function sideOfWall({ nx, nz }: Pick<Wall, 'nx' | 'nz'>): Side {
  const along = (side: Side) => WAY[side][0] * nx + WAY[side][1] * nz;
  return SIDES.reduce((best, side) => (along(side) > along(best) + 1e-6 ? side : best));
}

const KINDS = new Map([['tn', 'tänav'], ['pst', 'puiestee'], ['mnt', 'maantee']]);
const wordsOf = (name: string) => name.toLowerCase().split(/\s+/).filter(Boolean).map((w) => KINDS.get(w) ?? w);
/** Whether a street in an address is this one on the map, which writes it out: `F. Tuglase tn` is `Friedebert Tuglase tänav`,
 * and `Männi põik` is not `Männi tänav`. */
function sameStreet(short: string, long: string): boolean {
  const [a, b] = [wordsOf(short), wordsOf(long)];
  return a.length === b.length && a.every((w, i) => w === b[i] || (w.endsWith('.') && b[i]?.startsWith(w.slice(0, -1))));
}
/** The street of a short address such as `Männi tn 7a`; empty for a farm's name. */
const streetIn = (address: string) => /^(.*\D)\s+\d+\S*$/.exec(address.trim())?.[1] ?? '';

function onSegment([px, py]: Point, a: Point, b: Point): Point {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const k = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return [a[0] + dx * k, a[1] + dy * k];
}
const segments = (lines: readonly Line[]) => lines.flatMap((l) => l.slice(1).map((b, i) => [l[i] ?? b, b] as const));

/** One by one, since there may be more of them than a call takes. */
const least = <T>(all: readonly T[], of: (one: T) => number) => all.reduce((best, one) => Math.min(best, of(one)), Infinity);

/** Whether a point is within the edges, by how many of them are to one side of it. */
const within = ([x, y]: Point, edges: ReturnType<typeof segments>) =>
  edges.filter(([a, b]) => a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]).length % 2 === 1;
function away(p: Point, edges: ReturnType<typeof segments>): number {
  if (within(p, edges)) return 0;
  return least(edges, ([a, b]) => { const q = onSegment(p, a, b); return Math.hypot(q[0] - p[0], q[1] - p[1]); });
}
/** Metres from a point straight on until the first edge. */
function until(p: Point, way: Point, edges: ReturnType<typeof segments>): number {
  return least(edges, ([a, b]) => {
    const [ex, ey, wx, wy] = [b[0] - a[0], b[1] - a[1], a[0] - p[0], a[1] - p[1]];
    const across = way[0] * ey - way[1] * ex;
    if (Math.abs(across) < 1e-9) return Infinity;
    const [far, along] = [(wx * ey - wy * ex) / across, (wx * way[1] - wy * way[0]) / across];
    return far >= 0 && along >= 0 && along <= 1 ? far : Infinity;
  });
}

/** The way to the nearest of the streets, from the house's middle. */
function wayTo(streets: readonly Street[], [w, d]: readonly [number, number], own: (l: Line) => Line): Point | null {
  let best: Point | null = null;
  let nearest = Infinity;
  for (const [a, b] of segments(streets.flatMap((s) => s.lines).map(own))) {
    const q = onSegment([0, 0], a, b);
    const gap = Math.hypot(Math.max(0, Math.abs(q[0]) - w / 2), Math.max(0, Math.abs(q[1]) - d / 2));
    if (gap < nearest) [best, nearest] = [q, gap];
  }
  const far = best && Math.hypot(...best);
  return best && far ? [best[0] / far, best[1] / far] : null;
}

/** How much speaks for each side, in the order of `Side`. */
export function scoresOf(b: Shape, around: Around, address = ''): number[] {
  const walls = wallsOf(b);
  const [c, s] = turned(b);
  const own = (l: Line): Line => l.map(([x, y]) => [(x - b.x) * c + (y - b.y) * s, (x - b.x) * s - (y - b.y) * c]);
  const [w, , d] = b.size;
  const name = streetIn(address);
  const streets = around.streets ?? [];
  const way = (name ? wayTo(streets.filter((o) => o.name && sameStreet(name, o.name)), [w, d], own) : null) ?? wayTo(streets, [w, d], own);
  const [paved, roadLand] = [around.paved, around.roadLand].map((lines) => segments((lines ?? []).map(own)));
  const at = (side: Side) => walls.filter((o) => o.nx * WAY[side][0] + o.nz * WAY[side][1] > 0.94);
  const tops = SIDES.map((side) => {
    const long = at(side).reduce((sum, o) => sum + o.to - o.from, 0);
    return long ? at(side).reduce((sum, o) => sum + o.top * (o.to - o.from), 0) / long : null;
  });
  // a side cut off askew has no wall of its own to compare
  const known = tops.filter((t) => t !== null);
  const top = known.reduce((sum, t) => sum + t, 0) / known.length;
  const porches = new Set(walls.filter((o) => isPorch(o, walls)).map(sideOfWall));
  return SIDES.map((side) => {
    const [x, z] = WAY[side];
    const half = side % 2 === 0 ? d / 2 : w / 2;
    const offs = at(side).filter((o) => o.foot < 0.5).map((o) => o.off);
    const step = offs.length > 0 ? Math.max(...offs) - Math.min(...offs) : 0;
    return (way ? WEIGHT.street * (x * way[0] + z * way[1]) : 0)
      + WEIGHT.long * Number(w >= d === (side % 2 === 0))
      + WEIGHT.porch * Number(porches.has(side))
      + WEIGHT.step * Number(step > 0.6 && step < 3)
      + (paved?.length ? WEIGHT.paved * Math.exp(-away([x * (half + 2), z * (half + 2)], paved) / FADES.paved) : 0)
      + (roadLand?.length ? WEIGHT.roadLand * Math.exp(-until([x * half, z * half], [x, z], roadLand) / FADES.roadLand) : 0)
      + WEIGHT.gable * Number(((tops[side] ?? top) + (tops[(side + 2) % 4] ?? top)) / 2 - top > 0.25);
  });
}

export interface Front {
  side: Side;
  /** compass degrees: a later survey may turn the shape's own axes */
  bearing: number;
  door: DoorSpot;
}

/** The front of a home, with a door on it; null for a building that the guess was not measured on, and where no side has
 * room for a door. `address` is the short one, as `Männi tn 7`. The door is on one of `walls`: windows keep clear of it
 * only when they are asked for with the same ones. */
export function frontOf(b: Shape & Pick<TileBuilding, 'tyyp' | 'h'>, around: Around, address = '', walls = wallsOf(b)): Front | null {
  if (b.tyyp !== 10 || !isSmall(b) || b.size[0] * b.size[2] <= LEAST_M2) return null;
  const scores = scoresOf(b, around, address);
  for (const side of [...SIDES].sort((p, q) => (scores[q] ?? 0) - (scores[p] ?? 0))) {
    const door = doorOn(walls, WAY[side]);
    if (door) return { side, bearing: bearingOf(b, side), door };
  }
  return null;
}

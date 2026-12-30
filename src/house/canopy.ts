// The state's shape of a house closes every roof down to the ground, also a carport's or a porch's. A part under a lower
// roof can be opened: its outer walls go, posts hold the roof, and the wall of the house behind it comes down to the ground.
import type { TileBuilding } from '../state/types.ts';
import { nines, outOf, type Nine, type OnWall } from './shape.ts';

type Spot = readonly [x: number, y: number, z: number];
/** A line where a wall meets the lower roof, from left to right for someone who looks at that wall from outside. */
export interface Line { a: Spot; b: Spot; nx: number; nz: number; length: number }

/** The part of a house under one lower roof. */
export interface LowPart {
  /** where a touch or a link names it: a point under it */
  x: number;
  z: number;
  /** square metres */
  area: number;
  roof: Nine[];
  /** its outer walls' tops */
  outer: Line[];
  /** the feet of the house's walls that stand on it */
  inner: Line[];
}

/** Metres: how far a roof's edge may be from the wall under it, along the ground and up. */
const NEAR = { flat: 0.35, up: 0.45 };
/** A roof that someone walks under, and not a tower's. */
const HIGH = { from: 1.9, to: 4.6 };
const MOST_M2 = 90;

const corners = (t: Nine): [Spot, Spot, Spot] => [[t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]];
const sides = (t: Nine) => {
  const [p, q, r] = corners(t);
  return [[p, q, r], [q, r, p], [r, p, q]] as const;
};
const flatArea = (t: Nine) => Math.abs((t[3] - t[0]) * (t[8] - t[2]) - (t[5] - t[2]) * (t[6] - t[0])) / 2;
const same = (p: Spot, q: Spot) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 0.2 && Math.abs(p[1] - q[1]) < 0.2;

/** Where a place on the plan is by a line: metres along it from its left end, and out of its wall. */
const by = ({ a, b, nx, nz, length }: Line, x: number, z: number) => ({
  along: ((x - a[0]) * (b[0] - a[0]) + (z - a[2]) * (b[2] - a[2])) / length, off: (x - a[0]) * nx + (z - a[2]) * nz,
});

/** Whether one line runs in the other's wall, whichever way each looks. */
const within = (l: Line, o: Line) => {
  const { along, off } = by(o, (l.a[0] + l.b[0]) / 2, (l.a[2] + l.b[2]) / 2);
  return Math.abs(l.nx * o.nx + l.nz * o.nz) > 0.94 && Math.abs(off) < 0.15 && along > 0 && along < o.length;
};

/** Roof faces that meet edge to edge are one roof. */
function roofsOf(faces: readonly Nine[]): Nine[][] {
  const left = new Set(faces.filter((t) => flatArea(t) > 0.02));
  const roofs: Nine[][] = [];
  for (const first of left) {
    left.delete(first);
    const roof = [first];
    for (const t of roof) {
      for (const o of left) {
        const meet = sides(t).some(([p, q]) => sides(o).some(([a, b]) => (same(p, a) && same(q, b)) || (same(p, b) && same(q, a))));
        if (!meet) continue;
        left.delete(o);
        roof.push(o);
      }
    }
    roofs.push(roof);
  }
  return roofs;
}

/** How far a point is from a roof on the plan, and how high the roof is there. */
function over(roof: readonly Nine[], [x, , z]: Spot): { off: number; y: number } {
  let best = { off: Infinity, y: 0 };
  for (const t of roof) {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = corners(t);
    const whole = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const [v, w] = [((x - ax) * (cz - az) - (z - az) * (cx - ax)) / whole, ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / whole];
    if (v >= 0 && w >= 0 && v + w <= 1) return { off: 0, y: ay + v * (by - ay) + w * (cy - ay) };
    for (const [p, q] of sides(t)) {
      const [dx, dz] = [q[0] - p[0], q[2] - p[2]];
      const k = Math.min(1, Math.max(0, ((x - p[0]) * dx + (z - p[2]) * dz) / (dx * dx + dz * dz || 1)));
      const off = Math.hypot(p[0] + dx * k - x, p[2] + dz * k - z);
      if (off < best.off) best = { off, y: p[1] + (q[1] - p[1]) * k };
    }
  }
  return best;
}

/** The parts of a house that may be open under their roof, the largest first. */
export function lowParts(b: Pick<TileBuilding, 'walls' | 'roofs'>): LowPart[] {
  const walls = nines(b.walls);
  const roofs = roofsOf(nines(b.roofs));
  if (roofs.length < 2) return [];
  const top = Math.max(...roofs.flat().flatMap((t) => [t[1], t[4], t[7]]));
  return roofs
    .flatMap((roof): LowPart[] => {
      const all = roof.flatMap(corners);
      const area = roof.reduce((sum, t) => sum + flatArea(t), 0);
      if (area < 3 || area > MOST_M2 || Math.min(...all.map((p) => p[1])) < HIGH.from || Math.max(...all.map((p) => p[1])) > Math.min(HIGH.to, top - 0.1)) return [];
      const outer: Line[] = [];
      const feet: Line[] = [];
      const [west, east, north, south] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0])), Math.min(...all.map((p) => p[2])), Math.max(...all.map((p) => p[2]))];
      const nearby = ([x, , z]: Spot) => x > west - NEAR.flat && x < east + NEAR.flat && z > north - NEAR.flat && z < south + NEAR.flat;
      for (const t of walls) {
        // most of a big house's walls are nowhere near
        if (corners(t).filter(nearby).length < 2) continue;
        const n = outOf(t);
        if (!n) continue;
        const [nx, nz] = n;
        /** how much higher than the roof each corner is; not a number away from it */
        const ups = corners(t).map((p) => {
          const { off, y } = over(roof, p);
          return { up: p[1] - y, near: off < NEAR.flat && Math.abs(p[1] - y) < NEAR.up };
        });
        // the part's own wall goes down from the roof, or is the gable right under it; the house's goes up from it
        const [least, most] = [Math.min(...ups.map((c) => c.up)), Math.max(...ups.map((c) => c.up))];
        const stands = least > -NEAR.up && most - least > 0.1;
        for (const [i, [p, q, r]] of sides(t).entries()) {
          const [at, to] = [ups[i], ups[(i + 1) % 3]];
          const length = Math.hypot(q[0] - p[0], q[2] - p[2]);
          // along the roof, not across a low strip of wall over it
          if (length < 0.25 || !at?.near || !to?.near || Math.abs(at.up - to.up) > 0.15) continue;
          // a triangle under the line is the part's own wall, one over it is the house's that stands on the roof
          const k = ((r[0] - p[0]) * (q[0] - p[0]) + (r[2] - p[2]) * (q[2] - p[2])) / length ** 2;
          const above = r[1] > p[1] + (q[1] - p[1]) * k;
          if (above !== stands) continue;
          const rightward = (q[0] - p[0]) * nz - (q[2] - p[2]) * nx > 0;
          (above ? feet : outer).push({ a: rightward ? p : q, b: rightward ? q : p, nx, nz, length });
        }
      }
      // where the roof is hardly lower than the house's, the next line of that wall is as near: its foot is the lowest
      const inner = feet.filter((l) => !feet.some((o) => within(l, o) && o.a[1] + o.b[1] < l.a[1] + l.b[1] - 0.01));
      if (inner.length === 0 || outer.length === 0) return [];
      // its largest face's middle is surely under it
      const [big] = [...roof].sort((s, t) => flatArea(t) - flatArea(s));
      if (!big) return [];
      return [{ x: (big[0] + big[3] + big[6]) / 3, z: (big[2] + big[5] + big[8]) / 3, roof, outer, inner, area }];
    })
    .sort((s, t) => t.area - s.area);
}

/** The part that a touched or remembered place is under or beside. */
export function partAt(parts: readonly LowPart[], { x, z }: Pick<OnWall, 'x' | 'z'>): LowPart | null {
  const near = parts.map((part) => ({ part, off: over(part.roof, [x, 0, z]).off })).sort((a, b) => a.off - b.off)[0];
  return near && near.off < NEAR.flat ? near.part : null;
}

/** Whether a door is on a wall of this part, or on the one behind it. */
export const hasDoor = ({ outer, inner }: LowPart, d: Pick<OnWall, 'x' | 'z' | 'nx' | 'nz'>): boolean =>
  [...outer, ...inner].some((l) => {
    const { along, off } = by(l, d.x, d.z);
    return d.nx * l.nx + d.nz * l.nz > 0.94 && Math.abs(off) < 0.3 && along > 0 && along < l.length;
  });

/** What is left of a flat shape where `keep` is not below zero. */
function cut(shape: readonly Spot[], keep: (p: Spot) => number): Spot[] {
  return shape.flatMap((p, i): Spot[] => {
    const q = shape[(i + 1) % shape.length] ?? p;
    const [s, t] = [keep(p), keep(q)];
    const k = s / (s - t);
    const between: Spot[] = (s < 0) === (t < 0) ? [] : [[p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k]];
    return s < 0 ? between : [p, ...between];
  });
}
const fan = (shape: readonly Spot[]): number[] => {
  const [first, ...rest] = shape;
  return first ? rest.slice(1).flatMap((p, i) => [...first, ...(rest[i] ?? p), ...p]) : [];
};

/** The triangles without what is under the outer lines. */
function without(tris: readonly number[], lines: readonly Line[]): number[] {
  return nines(tris).flatMap((t) => {
    let left: Spot[][] = [corners(t)];
    for (const line of lines) {
      const { a, b, length } = line;
      if (corners(t).some((p) => Math.abs(by(line, p[0], p[2]).off) > 0.15)) continue;
      const along = (p: Spot) => by(line, p[0], p[2]).along;
      const top = (p: Spot) => p[1] - (a[1] + ((b[1] - a[1]) * along(p)) / length);
      left = left.flatMap((shape) => {
        const mid = cut(cut(shape, along), (p) => length - along(p));
        return [cut(shape, (p) => -along(p)), cut(shape, (p) => along(p) - length), cut(mid, top)].filter((s) => s.length > 2);
      });
    }
    return left.flatMap(fan);
  });
}

export interface Opened {
  building: TileBuilding;
  /** where posts stand, each up to the roof */
  posts: Spot[];
  /** the beams between them, under the roof's outer edge */
  beams: Line[];
}

/** The wall under a line, down to the ground. */
function down({ a, b }: Line): Nine[] {
  const [p, q]: [Spot, Spot] = [[a[0], 0, a[2]], [b[0], 0, b[2]]];
  return [[...p, ...q, ...b], [...p, ...b, ...a]];
}
const turned = (t: Nine): Nine => [t[0], t[1], t[2], t[6], t[7], t[8], t[3], t[4], t[5]];

/** The house with these of its low parts open. */
export function openUp(b: TileBuilding, parts: readonly LowPart[], low: readonly LowPart[] = parts): Opened {
  if (parts.length === 0) return { building: b, posts: [], beams: [] };
  const [outer, inner] = [parts.flatMap((p) => p.outer), parts.flatMap((p) => p.inner)];
  // a closed part beside an open one gets the wall that the two shared only in the data
  const shared = low.filter((p) => !parts.includes(p)).flatMap((p) => p.inner).filter((l) => outer.some((o) => within(l, o)));
  const posts: Spot[] = [];
  const put = ({ a, b: e, nx, nz }: Line, k: number) => {
    // a little inside the edge
    const [x, z] = [a[0] + (e[0] - a[0]) * k - nx * 0.1, a[2] + (e[2] - a[2]) * k - nz * 0.1];
    const free = inner.every((l) => [l.a, l.b].every((c) => Math.hypot(c[0] - x, c[2] - z) > 0.45));
    if (free && posts.every((o) => Math.hypot(o[0] - x, o[2] - z) > 0.6)) posts.push([x, a[1] + (e[1] - a[1]) * k, z]);
  };
  for (const line of outer) {
    const inset = Math.min(0.5, 0.1 / line.length);
    put(line, inset);
    put(line, 1 - inset);
    if (line.length < 4.6) continue;
    // one more between them, where a corner of the house behind divides the opening
    const at = inner.flatMap((l) => [l.a, l.b]).map((c) => by(line, c[0], c[2]).along / line.length);
    put(line, at.filter((k) => k > 0.25 && k < 0.75).sort((s, t) => Math.abs(s - 0.5) - Math.abs(t - 0.5))[0] ?? 0.5);
  }
  return { building: { ...b, walls: [...without([...b.walls, ...inner.flatMap(down).flat()], outer), ...shared.flatMap(down).flatMap(turned)], sokkel: without(b.sokkel, outer) }, posts, beams: outer };
}

/** Where a front door belongs under an opened roof: on the wall behind that looks out the way most of the opening does and is nearest to it. */
export function doorUnder({ outer, inner }: LowPart): OnWall | null {
  const [front] = [...outer].sort((s, t) => t.length - s.length);
  if (!front) return null;
  const depth = (l: Line) => (front.a[0] - l.a[0]) * front.nx + (front.a[2] - l.a[2]) * front.nz;
  const [wall] = inner.filter((l) => l.length > 1.5 && l.nx * front.nx + l.nz * front.nz > 0.94).sort((s, t) => depth(s) - depth(t));
  const at = wall ?? [...inner].sort((s, t) => t.length - s.length)[0];
  return at ? { x: (at.a[0] + at.b[0]) / 2, y: 0, z: (at.a[2] + at.b[2]) / 2, nx: at.nx, nz: at.nz } : null;
}

/** What the register says of a house's size, square metres and storeys; null where it is silent. */
export interface Areas {
  /** under the whole building, its open parts too */
  base: number | null;
  /** inside its walls */
  net: number | null;
  floors: number | null;
  cellars: number | null;
  year: number | null;
}

/** The part that is open by the register's sums: with it closed the house would have less room inside than houses have, and
 * without it as much as they do. Told only for a measured house of one storey; in older ones the sums are too rough. */
export function openBySize(parts: readonly LowPart[], { base, net, floors, cellars, year }: Areas): LowPart | null {
  if (!base || !net || floors !== 1 || cellars || !year || year < 1990 || net / base > 0.74) return null;
  return parts.find(({ area }) => net / (base - area) > 0.74 && net / (base - area) < 0.9) ?? null;
}

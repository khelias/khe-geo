// The state's roofs come in flat faces cut out along their own edges, and where two faces meet the cut is often a
// little beside the line on which they do, so that one stands a step of up to a metre above the other. The tiles
// (scripts/geo3d_tiles.py) grow eaves on those steps too. Here the faces are brought back to what the state gave, joined
// where their planes meet, and the walls, eaves and edges are drawn again from them.
import type { TileBuilding } from '../state/types.ts';

type Spot = readonly [number, number];
type Shape = Pick<TileBuilding, 'tyyp' | 'walls' | 'wallAo' | 'roofs' | 'fascia'>;
type Finish = Pick<TileBuilding, 'walls' | 'wallAo' | 'roofs' | 'fascia'>;

/** A corner of a face: which spot of the plan it stands on, and where it is. */
interface Corner {
  spot: number;
  x: number;
  y: number;
  z: number;
}

interface Face {
  ring: Corner[];
  /** how much higher the plane gets per metre of x and of z */
  slope: Spot;
}

type Point = Pick<Corner, 'x' | 'y' | 'z'>;

const reachOf = (b: Pick<Shape, 'tyyp'>) => (b.tyyp === 10 ? 1 : 0.65);

/** Corners this near in the plan are one, metres. */
const NEAR = 0.12;
/** The highest step that is a flaw of the cut and not of the house, and how far a corner may move to close it. */
const STEP = 0.95;
const MOVE = 1.2;
/** How far the roof reaches out over a wall, sloped and level, along its slope, and over a lower roof. */
const EAVES = { sloped: 0.4, level: 0.12, step: 0.15 };
const LIFT = 0.1;
const THICK = 0.2;

const at = <T>(list: readonly T[], i: number): T => list[(i + list.length) % list.length] as T;
const cross = (a: Spot, b: Spot, c: Spot) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const plan = (p: Point): Spot => [p.x, p.z];

export function areaOf(ring: readonly Spot[]): number {
  return ring.reduce((sum, p, i) => sum + p[0] * at(ring, i + 1)[1] - at(ring, i + 1)[0] * p[1], 0) / 2;
}

/** Cuts a polygon into triangles, by the numbers of its corners. */
export function earclip(ring: readonly Spot[]): [number, number, number][] {
  const left = ring.map((_, i) => i);
  if (areaOf(ring) < 0) left.reverse();
  const tris: [number, number, number][] = [];
  const inside = (p: Spot, a: Spot, b: Spot, c: Spot) => cross(a, b, p) >= -1e-7 && cross(b, c, p) >= -1e-7 && cross(c, a, p) >= -1e-7;
  const isEar = (i: number) => {
    const [a, b, c] = [at(left, i - 1), at(left, i), at(left, i + 1)];
    const [p, q, r] = [at(ring, a), at(ring, b), at(ring, c)];
    return cross(p, q, r) > 1e-7 && !left.some((k) => k !== a && k !== b && k !== c && inside(at(ring, k), p, q, r));
  };
  while (left.length > 3) {
    const i = left.findIndex((_, k) => isEar(k));
    if (i < 0) break;
    tris.push([at(left, i - 1), at(left, i), at(left, i + 1)]);
    left.splice(i, 1);
  }
  if (left.length === 3) tris.push([at(left, 0), at(left, 1), at(left, 2)]);
  return tris;
}

/** The outlines of the roof's faces, read from the edge strips that the tiles draw around each. */
function outlines(fascia: readonly number[]): Point[][] {
  const out: Point[][] = [];
  let ring: Point[] | null = null;
  for (let i = 0; i + 8 < fascia.length; i += 9) {
    const [x = 0, y = 0, z = 0, x2, y2 = 0, z2] = fascia.slice(i, i + 6);
    if (x === x2 && z === z2 && y > y2) {
      (ring ??= []).push({ x, y, z });
      i += 9;
    } else if (ring) {
      out.push(ring);
      ring = null;
    }
  }
  return ring ? [...out, ring] : out;
}

/** The faces as the state cut them: without the lift and the eaves that the tiles add. */
function original(b: Shape): Face[] {
  const tops: Point[] = [];
  for (let i = 0; i + 2 < b.walls.length; i += 3) tops.push({ x: b.walls[i] ?? 0, y: b.walls[i + 1] ?? 0, z: b.walls[i + 2] ?? 0 });
  const faces = outlines(b.fascia).flatMap((ring) => {
    let [nx, ny, nz] = [0, 0, 0];
    ring.forEach((p, i) => {
      const q = at(ring, i + 1);
      nx += (p.y - q.y) * (p.z + q.z);
      ny += (p.z - q.z) * (p.x + q.x);
      nz += (p.x - q.x) * (p.y + q.y);
    });
    const len = Math.hypot(nx, ny, nz) * (Math.sign(ny) || 1);
    [nx, ny, nz] = [nx / len, ny / len, nz / len];
    if (!(ny > 0.15)) return [];
    const lift = ny > 0.97 ? [0, 0.12, 0] as const : [nx * 0.08, ny * 0.08, nz * 0.08] as const;
    return [{ ring: ring.map((p) => ({ x: p.x - lift[0], y: p.y - lift[1], z: p.z - lift[2] })), slope: [-nx / ny, -nz / ny] as const }];
  });
  const far = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.z - q.z);
  return faces.map(({ ring, slope }, f) => ({
    slope,
    ring: ring.map((p, i) => {
      const grown = (Math.hypot(...slope) < 0.25 ? EAVES.level : EAVES.sloped) * reachOf(b);
      // how badly a corner fits: each edge beside it was moved by the eaves or not at all
      const misfit = (w: Point) => [at(ring, i - 1), at(ring, i + 1)].reduce((sum, q) => {
        const [a, d] = [[w.x - p.x, w.y - p.y, w.z - p.z] as const, [q.x - p.x, q.y - p.y, q.z - p.z] as const];
        const moved = Math.hypot(a[1] * d[2] - a[2] * d[1], a[2] * d[0] - a[0] * d[2], a[0] * d[1] - a[1] * d[0]) / (Math.hypot(...d) || 1);
        return sum + Math.min(moved, Math.abs(moved - grown));
      }, 0);
      const wall = tops
        .filter((w) => far(p, w) < STEP && Math.abs(p.y + slope[0] * (w.x - p.x) + slope[1] * (w.z - p.z) - w.y) < 0.06)
        .sort((v, w) => misfit(v) - misfit(w))[0];
      // a corner that two faces share is inside the roof, unless a wall's top is just where the eaves would have left from
      const shared = faces.some((o, k) => k !== f && o.ring.some((q) => far(p, q) < 0.06 && Math.abs(p.y - q.y) < 0.06));
      return { spot: -1, ...(wall && misfit(wall) < (shared ? 0.12 : 0.4) ? wall : p) };
    }),
  }));
}

/** Without corners that say nothing: the same one twice, or a way out and back along one line. */
function clean(ring: Corner[]): Corner[] {
  const out = [...ring];
  for (let i = 0; i < out.length && out.length > 2; i++) {
    const [c, next, after] = [at(out, i), at(out, i + 1), at(out, i + 2)];
    if (c.spot !== next.spot && c.spot !== after.spot) continue;
    out.splice((i + 1) % out.length, 1);
    i = -1;
  }
  return out;
}

/** Gives the corners that stand together one spot, and every face a corner where another's stands on its edge. */
function conform(faces: Face[]): void {
  const spots: Spot[] = [];
  for (const { ring, slope } of faces) {
    for (const c of ring) {
      const known = spots.findIndex((s) => Math.hypot(s[0] - c.x, s[1] - c.z) < NEAR);
      c.spot = known < 0 ? spots.push(plan(c)) - 1 : known;
      const [x, z] = at(spots, c.spot);
      Object.assign(c, { x, z, y: c.y + slope[0] * (x - c.x) + slope[1] * (z - c.z) });
    }
  }
  for (const face of faces) {
    face.ring = clean(face.ring).flatMap((a, i, ring) => {
      const b = at(ring, i + 1);
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const len = Math.hypot(dx, dz);
      const between = spots.flatMap(([x, z], spot) => {
        const k = ((x - a.x) * dx + (z - a.z) * dz) / len ** 2;
        if (ring.some((c) => c.spot === spot) || k * len < NEAR || (1 - k) * len < NEAR) return [];
        return Math.abs((x - a.x) * dz - (z - a.z) * dx) / len < NEAR ? [{ k, c: { spot, x, z, y: a.y + (b.y - a.y) * k } }] : [];
      });
      return [a, ...between.sort((p, q) => p.k - q.k).map(({ c }) => c)];
    });
    // one way round, so that the outside is on the same side of every edge
    if (areaOf(face.ring.map(plan)) > 0) face.ring.reverse();
  }
}

/** The edge of another face that runs along this one, as its corners by this one's two ends. */
function mate(faces: readonly Face[], own: Face, a: Corner, b: Corner): { face: Face; i: number; a: Corner; b: Corner } | null {
  for (const face of faces) {
    if (face === own) continue;
    const i = face.ring.findIndex((c, k) => c.spot === b.spot && at(face.ring, k + 1).spot === a.spot);
    if (i >= 0) return { face, i, a: at(face.ring, i + 1), b: at(face.ring, i) };
  }
  return null;
}

/** A chip of a slope that runs on past the ridge into the other side's air goes, where a chimney was in the way of the scan. */
function chip(faces: readonly Face[]): void {
  for (const face of faces) {
    for (let i = 0; i < face.ring.length && face.ring.length > 5; i++) {
      const [m, v, w, n] = [at(face.ring, i), at(face.ring, i + 1), at(face.ring, i + 2), at(face.ring, i + 3)];
      const size = -areaOf([m, v, w, n].map(plan));
      if (size <= 0 || size > 1.2 || Math.hypot(n.x - m.x, n.z - m.z) > 1.2) continue;
      const [one, two, three] = [mate(faces, face, m, v), mate(faces, face, v, w), mate(faces, face, w, n)];
      if (!one || one.face !== two?.face || one.face !== three?.face || v.y - one.b.y < 0.2 || w.y - three.a.y < 0.2) continue;
      for (const f of [face, one.face]) f.ring = f.ring.filter((c) => c.spot !== v.spot && c.spot !== w.spot);
      i = -1;
    }
  }
}

/** A narrow tip that runs down between two other roofs goes to the one under it. */
function trim(faces: readonly Face[]): void {
  for (const face of faces) {
    for (let i = 0; i < face.ring.length && face.ring.length > 3; i++) {
      const [m, v, n] = [at(face.ring, i - 1), at(face.ring, i), at(face.ring, i + 1)];
      const [p, q, r] = [plan(m), plan(v), plan(n)];
      const [one, two] = [Math.hypot(p[0] - q[0], p[1] - q[1]), Math.hypot(r[0] - q[0], r[1] - q[1])];
      const twice = Math.abs(cross(p, q, r));
      if (cross(p, q, r) >= 0 || twice > 1.6 || twice / (one * two) > 0.6 || (p[0] - q[0]) * (r[0] - q[0]) + (p[1] - q[1]) * (r[1] - q[1]) <= 0) continue;
      const [before, after] = [mate(faces, face, m, v), mate(faces, face, v, n)];
      const meets = (o: typeof before) => o !== null && Math.abs(o.a.y - (o === before ? m.y : v.y)) + Math.abs(o.b.y - (o === before ? v.y : n.y)) < 0.2;
      if (meets(before) || meets(after)) continue;
      const to = after ?? before;
      // a corner of the house itself
      if (!to) continue;
      const third = after ? m : n;
      const from = at(to.face.ring, to.i);
      const [sx, sz] = to.face.slope;
      to.face.ring.splice(to.i + 1, 0, { ...third, y: from.y + sx * (third.x - from.x) + sz * (third.z - from.z) });
      face.ring.splice(i, 1);
      i = -1;
    }
  }
  for (const face of faces) face.ring = clean(face.ring);
}

/** Solves three equations by Cramer's rule; null when they do not settle it. */
function solve(m: readonly (readonly [number, number, number])[], r: readonly number[]): [number, number, number] | null {
  const det = (k: number) => {
    const v = (i: number, j: number) => (j === k ? r[i] : m[i]?.[j]) ?? 0;
    return v(0, 0) * (v(1, 1) * v(2, 2) - v(1, 2) * v(2, 1)) - v(0, 1) * (v(1, 0) * v(2, 2) - v(1, 2) * v(2, 0)) + v(0, 2) * (v(1, 0) * v(2, 1) - v(1, 1) * v(2, 0));
  };
  const d = det(-1);
  return Math.abs(d) < 1e-9 ? null : [det(0) / d, det(1) / d, det(2) / d];
}

/** Moves the corners that stand a step apart to where their planes meet, along the wall if they are on one. */
function join(faces: readonly Face[]): void {
  const spots = new Map<number, { face: Face; c: Corner }[]>();
  for (const face of faces) for (const c of face.ring) spots.set(c.spot, [...(spots.get(c.spot) ?? []), { face, c }]);
  for (const all of spots.values()) {
    all.sort((p, q) => p.c.y - q.c.y);
    const groups: (typeof all)[] = [];
    for (const one of all) {
      const last = groups.at(-1)?.at(-1);
      if (last && one.c.y - last.c.y <= STEP) groups.at(-1)?.push(one);
      else groups.push([one]);
    }
    for (const group of groups) {
      const spread = (group.at(-1)?.c.y ?? 0) - (group[0]?.c.y ?? 0);
      if (spread < 0.005) continue;
      const rows: [number, number, number, number, number][] = [[1, 0, 0, 0, 1e-3], [0, 1, 0, 0, 1e-3]];
      for (const { face, c } of group) {
        rows.push([face.slope[0], face.slope[1], -1, -c.y, 1]);
        const i = face.ring.indexOf(c);
        for (const [a, b] of [[at(face.ring, i - 1), c], [c, at(face.ring, i + 1)]] as const) {
          const other = mate(faces, face, a, b);
          if (other && Math.abs(other.a.y - a.y) <= STEP && Math.abs(other.b.y - b.y) <= STEP) continue;
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          rows.push([(b.z - a.z) / len, (a.x - b.x) / len, 0, 0, 100]);
        }
      }
      const sum = (i: 0 | 1 | 2, j: 0 | 1 | 2 | 3) => rows.reduce((s, r) => s + r[i] * r[j] * r[4], 0);
      const met = solve(([0, 1, 2] as const).map((i) => [sum(i, 0), sum(i, 1), sum(i, 2)] as const), ([0, 1, 2] as const).map((i) => sum(i, 3)));
      const mean = group.reduce((s, { c }) => s + c.y, 0) / group.length;
      const before = group.map(({ c }) => ({ ...c }));
      const put = (dx: number, dz: number, y: number) => {
        group.forEach(({ c }, i) => Object.assign(c, { x: (before[i]?.x ?? 0) + dx, z: (before[i]?.z ?? 0) + dz, y }));
      };
      if (met && Math.hypot(met[0], met[1]) < MOVE && group.every(({ c }) => Math.abs(met[2] - c.y) < STEP) && group.every(({ face, c }) => Math.abs(c.y + face.slope[0] * met[0] + face.slope[1] * met[1] - met[2]) < 0.15)) {
        put(...met);
        if (group.every(({ face }) => simple(face.ring.map(plan)))) continue;
        group.forEach(({ c }, i) => Object.assign(c, before[i]));
      }
      if (spread < 0.3) put(0, 0, mean);
    }
  }
}

/** Whether an outline still goes round one way without crossing itself. */
function simple(ring: readonly Spot[]): boolean {
  if (areaOf(ring) >= 0) return false;
  return ring.every((a, i) => ring.every((c, k) => {
    if (k <= i + 1 || (i === 0 && k === ring.length - 1)) return true;
    const [b, d] = [at(ring, i + 1), at(ring, k + 1)];
    return cross(a, b, c) * cross(a, b, d) >= -1e-9 || cross(c, d, a) * cross(c, d, b) >= -1e-9;
  }));
}

/** The slope that an edge stands over without a corner in common, as a dormer does; its height by the edge's two ends. */
function below(faces: readonly Face[], own: Face, a: Point, b: Point, [nx, nz]: Spot): { a: Point; b: Point } | null {
  const [x, z] = [(a.x + b.x) / 2 + nx * 0.1, (a.z + b.z) / 2 + nz * 0.1];
  let best: { a: Point; b: Point } | null = null;
  for (const { ring, slope } of faces) {
    if (ring === own.ring) continue;
    const inside = ring.filter((p, i) => {
      const q = at(ring, i + 1);
      return p.z > z !== q.z > z && x < p.x + ((z - p.z) / (q.z - p.z)) * (q.x - p.x);
    }).length % 2 === 1;
    const c = at(ring, 0);
    const [ya, yb] = [a, b].map((p) => c.y + slope[0] * (p.x - c.x) + slope[1] * (p.z - c.z)) as [number, number];
    if (!inside || ya + yb > a.y + b.y || (best && ya + yb < best.a.y + best.b.y)) continue;
    best = { a: { ...a, y: ya }, b: { ...b, y: yb } };
  }
  return best;
}

/** One length of an edge that has a wall under it: its ends and the wall's feet. */
interface Drop {
  a: Point;
  b: Point;
  low: Point;
  low2: Point;
}

/** The walls under an edge: none where another roof meets it or stands higher, down to a lower roof, else to the ground. */
function wallsUnder(faces: readonly Face[], own: Face, a: Corner, b: Corner, n: Spot): { drops: Drop[]; open: boolean } {
  const along = (p: Point, q: Point, t: number): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t });
  const other = mate(faces, own, a, b);
  const [da, db] = other ? [a.y - other.a.y, b.y - other.b.y] : [0, 0];
  if (other && Math.abs(da) < 0.04 && Math.abs(db) < 0.04) return { drops: [], open: false };
  // cut where the two roofs cross, or where a lower one begins and ends under the edge
  const cuts = [0, 1];
  if (other && da * db < 0) cuts.push(da / (da - db));
  if (!other) {
    const [p, q]: [Spot, Spot] = [[a.x + n[0] * 0.1, a.z + n[1] * 0.1], [b.x + n[0] * 0.1, b.z + n[1] * 0.1]];
    for (const { ring } of faces) {
      if (ring === own.ring) continue;
      ring.forEach((c, i) => {
        const d = at(ring, i + 1);
        const [c1, c2] = [cross(plan(c), plan(d), p), cross(plan(c), plan(d), q)];
        if (c1 * c2 < 0 && cross(p, q, plan(c)) * cross(p, q, plan(d)) <= 0) cuts.push(c1 / (c1 - c2));
      });
    }
  }
  cuts.sort((s, t) => s - t);
  let open = false;
  const drops = cuts.slice(1).flatMap((to, i): Drop[] => {
    const from = cuts[i] ?? 0;
    if (to - from < 1e-3) return [];
    const [p, q] = [along(a, b, from), along(a, b, to)];
    const under = other
      ? { a: along(other.a, other.b, from), b: along(other.a, other.b, to) }
      : below(faces, own, p, q, n);
    if (under && p.y + q.y - under.a.y - under.b.y < 0.02) return [];
    if (!under) open = true;
    return [{ a: p, b: q, low: { ...p, y: under ? Math.min(p.y, under.a.y) : 0 }, low2: { ...q, y: under ? Math.min(q.y, under.b.y) : 0 } }];
  });
  return { drops, open };
}

/** Draws the walls, the roof and its edges from the faces; null when a face cannot be drawn whole. */
function draw(faces: readonly Face[], reach: number): Finish | null {
  const out: Finish = { walls: [], wallAo: [], roofs: [], fascia: [] };
  const push = (list: number[], ...points: Point[]) => { for (const p of points) list.push(p.x, p.y, p.z); };
  for (const face of faces) {
    const { ring, slope } = face;
    const level = Math.hypot(...slope) < 0.25;
    const sides = ring.map((a, i) => {
      const b = at(ring, i + 1);
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const n = [(a.z - b.z) / len, (b.x - a.x) / len] as const;
      const { drops, open } = wallsUnder(faces, face, a, b, n);
      const step = drops.reduce((most, d) => Math.max(most, d.a.y - d.low.y, d.b.y - d.low2.y), 0);
      return { a, b, drops, n, eaves: open ? ((level ? EAVES.level : EAVES.sloped) * reach) / Math.hypot(1, slope[0] * n[0] + slope[1] * n[1]) : Math.min(EAVES.step, step) };
    });
    const grow = (most: number) => ring.map((c, i): Point => {
      const [p, q] = [at(sides, i - 1), at(sides, i)];
      const turn = p.n[0] * q.n[1] - p.n[1] * q.n[0];
      const wide = Math.max(p.eaves, q.eaves);
      let [dx, dz] = Math.abs(turn) < 0.2
        ? (p.eaves >= q.eaves ? [p.n[0] * wide, p.n[1] * wide] : [q.n[0] * wide, q.n[1] * wide])
        : [(p.eaves * q.n[1] - q.eaves * p.n[1]) / turn, (q.eaves * p.n[0] - p.eaves * q.n[0]) / turn];
      const far = Math.hypot(dx, dz);
      if (far > most * wide) [dx, dz] = [(dx / far) * most * wide, (dz / far) * most * wide];
      return { x: c.x + dx, y: c.y + slope[0] * dx + slope[1] * dz + LIFT, z: c.z + dz };
    });
    // a short edge has no room for the whole of its eaves
    const top = [2, 1, 0.5].map(grow).find((t) => simple(t.map(plan))) ?? grow(0);
    const outline = top.map(plan);
    const tris = earclip(outline);
    const whole = Math.abs(areaOf(outline));
    if (Math.abs(tris.reduce((s, t) => s + Math.abs(areaOf(t.map((k) => at(outline, k)))), 0) - whole) > 0.02 * whole + 0.05) return null;
    // facing up
    for (const [i, j, k] of tris) push(out.roofs, at(top, i), at(top, k), at(top, j));
    sides.forEach(({ a, b, drops }, i) => {
      if (drops.length === 0) return;
      for (const d of drops) {
        const corners = [d.low, d.low2, d.b, d.low, d.b, d.a];
        push(out.walls, ...corners);
        for (const p of corners) {
          out.wallAo.push(Math.min(0.84 + 0.16 * Math.min(1, p.y / 0.75), 0.76 + 0.24 * Math.min(1, (Math.max(d.a.y, d.b.y) - p.y) / 0.9)));
        }
      }
      const down = (p: Point, by: number): Point => ({ x: p.x, y: p.y + by, z: p.z });
      const [p, q] = [at(top, i), at(top, i + 1)];
      const [under, under2] = [down(p, -THICK), down(q, -THICK)];
      push(out.fascia, p, under, under2, p, under2, q);
      const [in_, in2] = [down(a, LIFT - THICK), down(b, LIFT - THICK)];
      push(out.fascia, under, in_, in2, under, in2, under2);
    });
  }
  return out;
}

/** The building with its roof in one piece; as it was when its data cannot be read or drawn. */
export function mended<T extends Shape>(b: T): T {
  let faces = original(b);
  // a face too narrow to have three corners of its own is left out
  const settle = () => {
    conform(faces);
    faces = faces.filter((f) => f.ring.length > 2);
  };
  settle();
  chip(faces);
  trim(faces);
  join(faces);
  settle();
  trim(faces);
  const drawn = faces.length > 0 ? draw(faces, reachOf(b)) : null;
  return drawn ? { ...b, ...drawn } : b;
}

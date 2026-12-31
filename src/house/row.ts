// Homes side by side under one roof. The register says how many there are, not which stands where, so they are as wide as
// each other. One's own is the one with the front door; each of the others gets a door like it.
import { toPosNum, type EhrBuildingPayload } from '../state/ehr.ts';
import type { Around } from '../state/around.ts';
import type { TileBuilding } from '../state/types.ts';
import { bearingOf, frontOf, scoresOf, WAY, type Front, type Side } from './front.ts';
import { doorAt, doorOn, wallsOf, type DoorSpot, type OnWall, type Wall } from './shape.ts';

/** How many homes a row may have. */
export const HOMES = { least: 2, most: 20 };
/** Metres that a home is wide at least, and where somebody has said how many there are: a new survey may find a house a little
 * shorter, and it keeps its homes. */
const NARROW = { usual: 4, said: 3 };
/** A section of a row or of a semi-detached house, a house of two dwellings, a row house: the register's codes of use. */
const ROWS = new Set(['11102', '11212', '11221']);

const list = <T>(v: T | readonly T[] | null | undefined): readonly T[] => (Array.isArray(v) ? v as readonly T[] : [v as T]).filter((o) => o !== null && o !== undefined);

/** Whether the register has it as a row house, or as one of two homes. */
export const isRow = (payload: EhrBuildingPayload | null): boolean => ROWS.has(payload?.ehitis?.ehitiseAndmed?.kaosKood ?? '');

/** How many homes the register counts in this building of a row house; null for any other. `ehr` is the map's: a record of
 * several buildings is `…-2` for the second. What the register says of the homes in each is not to be relied on, so they are
 * shared out by the ground that each building stands on. */
export function homesIn(payload: EhrBuildingPayload | null, ehr = ''): number | null {
  const said = payload?.ehitis;
  if (!said || !isRow(payload)) return null;
  const all = list(said.ehitiseKehand?.kehand).flatMap((body) => list(body.ehitiseOsad?.ehitiseOsa)).filter((o) => o.liik === 'K').length;
  const shapes = list(said.ehitiseKujud?.ruumikuju).map((s) => ({ which: String(s.kujuJnr ?? 1), base: toPosNum(s.pindala) ?? 0 }));
  const part = /-(\d+)$/.exec(ehr)?.[1];
  const own = shapes.find((s) => s.which === (part ?? '1'))?.base ?? 0;
  const ground = shapes.reduce((sum, s) => sum + s.base, 0);
  if ((shapes.length > 1 || part) && !own) return null;
  const count = shapes.length > 1 ? Math.round((all * own) / ground) : all;
  return count >= HOMES.least && count <= HOMES.most ? count : null;
}

/** Where the homes stand: along one side, `from` its left end `to` its right one for someone who looks at it from outside. */
export interface Row {
  side: Side;
  from: number;
  to: number;
  count: number;
}
const along = (side: Side, { x, z }: Pick<OnWall, 'x' | 'z'>): number => x * WAY[side][1] - z * WAY[side][0];

/** The most homes that fit side by side with the usual room, up to `HOMES.most`. */
export function roomFor(b: Pick<TileBuilding, 'size'>, walls: readonly Wall[], front: Side, left = false): number {
  const { from, to } = sideFor(b, walls, front, left);
  return Math.min(HOMES.most, Math.max(0, Math.floor((to - from) / NARROW.usual)));
}

/** The row on the front side; where a home at the end has its door in the gable, on the long side to the right of that, or to
 * its `left`, for someone who looks at the gable. It has as many of the homes as fit, and is null where not even two do. */
export function rowOf(b: Pick<TileBuilding, 'size'>, walls: readonly Wall[], front: Side, count: number, left = false): Row | null {
  const { side, from, to } = sideFor(b, walls, front, left);
  const fit = Math.min(count, HOMES.most, Math.floor((to - from) / NARROW.said + 1e-6));
  return fit >= HOMES.least ? { side, from, to, count: fit } : null;
}

function sideFor({ size: [w, , d] }: Pick<TileBuilding, 'size'>, walls: readonly Wall[], front: Side, left: boolean): Omit<Row, 'count'> {
  const side = front % 2 === (w >= d ? 0 : 1) ? front : (((front + (left ? 3 : 1)) % 4) as Side);
  const [x, z] = WAY[side];
  const ends = walls.filter((o) => o.nx * x + o.nz * z > 0.94 && o.foot < 0.5)
    .flatMap((o) => [o.from, o.to].map((u) => along(side, { x: o.off * o.nx + u * o.nz, z: o.off * o.nz - u * o.nx })));
  return { side, from: Math.min(...ends), to: Math.max(...ends) };
}

/** Which home a place belongs to, from the left; one past an end to the last. */
export const homeAt = (row: Row, spot: Pick<OnWall, 'x' | 'z'>): number =>
  Math.min(row.count - 1, Math.max(0, Math.floor(((along(row.side, spot) - row.from) / (row.to - row.from)) * row.count)));

/** A door in the middle of a home, or as near to that as it goes. */
export function doorOfHome(walls: readonly Wall[], row: Row, home: number, others: readonly DoorSpot[] = []): DoorSpot | null {
  const wide = (row.to - row.from) / row.count;
  const [from, to] = [row.from + home * wide, row.from + (home + 1) * wide];
  return doorOn(walls, WAY[row.side], { others, within: (spot) => along(row.side, spot) > from && along(row.side, spot) < to, middle: (from + to) / 2 });
}

/** The doors of the homes beside one's own, each where the `others`, the front door first, leave room for it. */
export function homeDoors(walls: readonly Wall[], row: Row, others: readonly DoorSpot[], width = 0): DoorSpot[] {
  const [own] = others;
  const doors: DoorSpot[] = [];
  for (let home = 0; home < row.count; home++) {
    if (own && home === homeAt(row, own)) continue;
    const beside = [...others, ...doors];
    const door = doorOfHome(walls, row, home, beside);
    if (door) doors.push((width > door.width && doorAt([door.wall], door, width, beside, true)) || door);
  }
  return doors;
}

/** The front of a row house where so many homes fit: its door is in the middle of the home where `frontOf` would have it, on the
 * long side, the likelier of the two when that is in a gable. */
export function frontOfRow(b: Parameters<typeof frontOf>[0], around: Around, address: string, count: number, walls = wallsOf(b)): Front | null {
  const guess = frontOf(b, around, address, walls);
  if (!guess) return null;
  const scores = scoresOf(b, around, address);
  const left = (scores[(guess.side + 3) % 4] ?? 0) > (scores[(guess.side + 1) % 4] ?? 0);
  const row = count <= roomFor(b, walls, guess.side, left) ? rowOf(b, walls, guess.side, count, left) : null;
  if (!row) return null;
  const door = doorOfHome(walls, row, homeAt(row, guess.door));
  return door ? { side: row.side, bearing: bearingOf(b, row.side), door } : guess;
}

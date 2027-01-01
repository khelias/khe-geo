// What was measured on houses ahead of time (scripts/found.py), by the square it lies in.
import type { Chimney, Known } from '../house/house.ts';
import { MOST } from '../house/repair.ts';
import { fetchJson } from './inads.ts';
import { tileKeysFor } from './select.ts';
import type { AddressPick, TileBuilding } from './types.ts';

/** What the laser told of one house, in the building's own metres: a list that is not there is not known. */
interface Measured {
  /** the flight's */
  year?: unknown;
  /** [x, y, northDeg] of the building then, which its places are measured from */
  at?: unknown;
  /** [x, y, z, up] */
  chimneys?: unknown;
}
/** By the building's `etak`. */
export type FoundHomes = Readonly<Record<string, Measured | undefined>>;
export const NOTHING_FOUND: FoundHomes = {};

/** Everything that was measured round a place, as far round it as the tiles are asked for; nothing where nobody has measured or no answer came. Never fails. */
export async function fetchFound(at: Pick<AddressPick, 'x' | 'y'>, fetchFn: typeof fetch = fetch, signal?: AbortSignal, margin?: number): Promise<FoundHomes> {
  const squares = await Promise.all(tileKeysFor(at.x, at.y, margin).map(([tx, ty]) => fetchJson<{ homes?: FoundHomes }>(`/api/eelvaade/found/${String(tx)}_${String(ty)}`, fetchFn, signal)));
  return Object.assign({}, ...squares.map((s) => (s && s !== 404 ? s.homes : null))) as FoundHomes;
}

const isChimney = (c: unknown): c is [number, number, number, number] => Array.isArray(c) && c.length === 4 && c.every(Number.isFinite);

/** The chimneys of a house as they were measured, none of them too; null where that is not known. `built` is the year the register
 * has it in use from: over a house that was not finished yet, the laser saw only that there was no chimney so far. */
export function measuredChimneys(found: FoundHomes, { etak, x, y, northDeg }: Pick<TileBuilding, 'etak' | 'x' | 'y' | 'northDeg'>, built: number | null = null): Known<Chimney[]> | null {
  const { chimneys: list, year, at } = found[etak] ?? {};
  if (!Array.isArray(list) || !list.every(isChimney)) return null;
  // a tile built anew may have the house otherwise, and places from before are then elsewhere on it
  if (!Array.isArray(at) || ![x, y, northDeg].every((v, i) => Math.abs(v - Number(at[i])) < 0.1)) return null;
  if (!list.length && built !== null && !(typeof year === 'number' && year > built)) return null;
  return { from: 'laser', value: list.slice(0, MOST.chimneys).map(([x, y, z, up]) => ({ x, y, z, up })) };
}

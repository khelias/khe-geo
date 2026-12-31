import { fetchJson } from './inads.ts';
import { unpack, type PackedBuilding } from './packed.ts';
import type { AddressPick, Box, PreviewModel, TileBuilding, TilePayload } from './types.ts';

export const TILE_SIZE_M = 500;
/** The tiles' forms and the side of a square in each: `v2` is packed, for a page that a slow network has to bring soon. */
const SQUARE_M = { v1: TILE_SIZE_M, v2: 250 } as const;
export type TileForm = keyof typeof SQUARE_M;
export const EDGE_MARGIN_M = 20;
/** For a home in a larger building, whose middle may be further away. */
export const HOME_MARGIN_M = 80;
const MAX_NEAREST_M = 15;
/** The tiles beside the pick's own are not waited for longer: a house stands without its further neighbours. */
const BESIDE_MS = 6000;

/** The tile a point is in, and the ones within `margin` metres of it. */
export function tileKeysFor(x: number, y: number, margin = EDGE_MARGIN_M, form: TileForm = 'v1'): [number, number][] {
  const side = SQUARE_M[form];
  /** the point's own row or column first */
  const near = (at: number): number[] => {
    const own = Math.floor(at / side);
    const [from, to] = [Math.floor((at - margin) / side), Math.ceil((at + margin) / side) - 1];
    return [own, ...Array.from({ length: to - from + 1 }, (_, k) => from + k).filter((k) => k !== own)];
  };
  const columns = near(x);
  return near(y).flatMap((ty) => columns.map((tx): [number, number] => [tx, ty]));
}

type Point = Pick<AddressPick, 'x' | 'y'>;
const fromMiddle = (b: TileBuilding, { x, y }: Point): number => Math.hypot(b.x - x, b.y - y);
/** Metres from a point to the box round a building, none when it is in it. */
function outside(b: TileBuilding, { x, y }: Point): number {
  const [east, north, turn] = [x - b.x, y - b.y, (b.northDeg * Math.PI) / 180];
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return Math.hypot(Math.max(0, Math.abs(east * c + north * s) - b.size[0] / 2), Math.max(0, Math.abs(north * c - east * s) - b.size[2] / 2));
}

/** The number of the whole building: a home in it, and a part of it on the state's map, have their own after a dash. */
export const wholeCode = (ehrCode: string): string => ehrCode.split('-', 1)[0] ?? '';

/** The building with the address's own number in the building register or the address system; for a home in a larger
 * building the part of that building nearest to it. */
export function matchBuilding(
  buildings: readonly TileBuilding[],
  pick: Pick<AddressPick, 'ehrCode' | 'adsOid' | 'x' | 'y'>,
): TileBuilding | null {
  if (pick.ehrCode) {
    const byEhr = buildings.find((b) => b.ehr === pick.ehrCode);
    if (byEhr) return byEhr;
  }
  if (pick.adsOid) {
    const byAds = buildings.find((b) => b.ads === pick.adsOid);
    if (byAds) return byAds;
  }
  // only for a home: the number of a whole building has always meant that building alone, also in links that people have sent
  if (!pick.ehrCode.includes('-')) return null;
  const [near] = buildings
    .filter((b) => wholeCode(b.ehr) === wholeCode(pick.ehrCode))
    .sort((a, b) => outside(a, pick) - outside(b, pick) || fromMiddle(a, pick) - fromMiddle(b, pick));
  return near ?? null;
}

export function pickBuilding(
  buildings: TileBuilding[],
  pick: Pick<AddressPick, 'ehrCode' | 'adsOid' | 'x' | 'y'>,
): TileBuilding | null {
  const exact = matchBuilding(buildings, pick);
  if (exact) return exact;
  let best: TileBuilding | null = null;
  let bestScore = Infinity;
  for (const b of buildings) {
    const dist = fromMiddle(b, pick);
    if (dist > MAX_NEAREST_M) continue;
    // Prefer residential/public (`tyyp === 10`) slightly over outbuildings at similar distance
    const score = dist + (b.tyyp === 10 ? 0 : 4);
    if (score < bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return best;
}

export function toPreviewModel(shortAddress: string, main: TileBuilding): PreviewModel {
  return {
    source: 'maa-amet-lod2',
    shortAddress,
    northDeg: main.northDeg,
    height: main.h,
    roofFaces: main.roofFaces,
    size: main.size,
    walls: main.walls,
    wallAo: main.wallAo,
    sokkel: main.sokkel,
    roofs: main.roofs,
    fascia: main.fascia,
    footprint: main.footprint,
  };
}

/** Fetches the relevant tile(s) from `/api/eelvaade/<form>/<tx>_<ty>` and returns their buildings, and
 * whether every tile answered: if not, a house that is missing may still have a shape. `v2` is for a point that is a
 * building's middle, as a link has it: an address may have its largest home further away than the small squares reach.
 * `beside` are the buildings of other squares that reach into these, by their boxes alone; a large tile has them all itself. */
export async function fetchTileBuildings(
  pick: Pick<AddressPick, 'x' | 'y'>,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
  margin?: number,
  timeoutMs = BESIDE_MS,
  form: TileForm = 'v1',
): Promise<{ buildings: TileBuilding[]; beside: Box[]; whole: boolean }> {
  const keys = tileKeysFor(pick.x, pick.y, margin, form);
  // the small squares that together are the large tile of the point are waited for as long as that tile
  const large = ([tx, ty]: readonly [number, number]) => (form === 'v2' ? `${String(tx >> 1)}_${String(ty >> 1)}` : `${String(tx)}_${String(ty)}`);
  const own = keys[0] && large(keys[0]);
  const tiles = await Promise.all(
    keys.map((key) =>
      fetchJson<TilePayload<TileBuilding | PackedBuilding>>(`/api/eelvaade/${form}/${String(key[0])}_${String(key[1])}`, fetchFn, signal, large(key) === own ? timeoutMs : BESIDE_MS),
    ),
  );
  // every large tile has its small squares, also the empty ones: where one is missing, the large one is asked
  if (form === 'v2' && tiles[0] === 404) return fetchTileBuildings(pick, fetchFn, signal, margin, timeoutMs);
  const buildings: TileBuilding[] = [];
  const beside: Box[] = [];
  for (const t of tiles) {
    if (!t || t === 404 || !Array.isArray(t.buildings)) continue;
    for (const b of t.buildings) buildings.push('p' in b ? unpack(b) : b);
    for (const [x, y, width, depth, northDeg] of t.beside ?? []) beside.push({ x, y, size: [width, 0, depth], northDeg });
  }
  return { buildings, beside, whole: !tiles.includes(null) };
}

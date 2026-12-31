import { fetchJson } from './inads.ts';
import type { AddressPick, PreviewModel, TileBuilding, TilePayload } from './types.ts';

export const TILE_SIZE_M = 500;
export const EDGE_MARGIN_M = 20;
/** For a home in a larger building, whose middle may be further away. */
export const HOME_MARGIN_M = 80;
const MAX_NEAREST_M = 15;
/** The tiles beside the pick's own are not waited for longer: a house stands without its further neighbours. */
const BESIDE_MS = 6000;

/** The tile a point is in, and the ones within `margin` metres of it (under half a tile). */
export function tileKeysFor(x: number, y: number, margin = EDGE_MARGIN_M): [number, number][] {
  const tx = Math.floor(x / TILE_SIZE_M);
  const ty = Math.floor(y / TILE_SIZE_M);
  const keys: [number, number][] = [[tx, ty]];
  const ox = x - tx * TILE_SIZE_M;
  const oy = y - ty * TILE_SIZE_M;
  const dx = ox < margin ? -1 : ox > TILE_SIZE_M - margin ? 1 : 0;
  const dy = oy < margin ? -1 : oy > TILE_SIZE_M - margin ? 1 : 0;
  if (dx !== 0) keys.push([tx + dx, ty]);
  if (dy !== 0) keys.push([tx, ty + dy]);
  if (dx !== 0 && dy !== 0) keys.push([tx + dx, ty + dy]);
  return keys;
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

/** Fetches the relevant 500 m tile(s) from `/api/eelvaade/v1/<tx>_<ty>` and returns their buildings, and
 * whether every tile answered: if not, a house that is missing may still have a shape. */
export async function fetchTileBuildings(
  pick: Pick<AddressPick, 'x' | 'y'>,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
  margin?: number,
  timeoutMs = BESIDE_MS,
): Promise<{ buildings: TileBuilding[]; whole: boolean }> {
  const keys = tileKeysFor(pick.x, pick.y, margin);
  const tiles = await Promise.all(
    keys.map(([tx, ty], i) =>
      fetchJson<TilePayload>(`/api/eelvaade/v1/${String(tx)}_${String(ty)}`, fetchFn, signal, i === 0 ? timeoutMs : BESIDE_MS),
    ),
  );
  const buildings: TileBuilding[] = [];
  for (const t of tiles) {
    if (t && t !== 404 && Array.isArray(t.buildings)) buildings.push(...t.buildings);
  }
  return { buildings, whole: !tiles.includes(null) };
}

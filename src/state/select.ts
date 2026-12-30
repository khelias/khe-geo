import { fetchJson } from './inads.ts';
import type { AddressPick, PreviewModel, TileBuilding, TilePayload } from './types.ts';

export const TILE_SIZE_M = 500;
export const EDGE_MARGIN_M = 20;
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

/** The building with the address's own number in the building register or the address system. */
export function matchBuilding(
  buildings: readonly TileBuilding[],
  pick: Pick<AddressPick, 'ehrCode' | 'adsOid'>,
): TileBuilding | null {
  if (pick.ehrCode) {
    const byEhr = buildings.find((b) => b.ehr === pick.ehrCode);
    if (byEhr) return byEhr;
  }
  if (pick.adsOid) {
    const byAds = buildings.find((b) => b.ads === pick.adsOid);
    if (byAds) return byAds;
  }
  return null;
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
    const dist = Math.hypot(b.x - pick.x, b.y - pick.y);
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

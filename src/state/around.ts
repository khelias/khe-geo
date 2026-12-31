// What lies round a house on the state's map: streets, paved ground and the plots that roads stand on. It tells which
// side of the house people come from (house/front.ts). Asked straight from the browser, a few kilobytes at a time.
import { fetchJson } from './inads.ts';
import type { AddressPick } from './types.ts';

/** Points in L-EST97, metres east and north. */
export type Line = readonly (readonly [number, number])[];
export interface Street {
  name: string | null;
  lines: readonly Line[];
}
/** Each null until it has come, and for good when it does not. */
export interface Around {
  streets: readonly Street[] | null;
  /** the edges of all paved ground: driveways, car parks and the streets' own surface, but squares and ball courts too */
  paved: readonly Line[] | null;
  /** the edges of the plots that belong to roads */
  roadLand: readonly Line[] | null;
}
export const NOTHING_AROUND: Around = { streets: null, paved: null, roadLand: null };

const WFS = 'https://gsavalik.envir.ee/geoserver';
const TIMEOUT_MS = 4000;
/** Metres to each side of the address that are asked for. */
const REACH = { streets: 80, paved: 40, plots: 45 };
/** A path for walking or cycling is not what a house stands by. */
const PATHS = new Set(['Rada', 'Kergliiklustee']);
const ROAD_LAND = 'TRANSPORDIMAA';

interface Feature {
  geometry?: { type?: string; coordinates?: unknown } | null;
  properties?: Record<string, unknown> | null;
}

function urlOf(space: string, layer: string, properties: string, { x, y }: Pick<AddressPick, 'x' | 'y'>, reach: number): string {
  const box = [x - reach, y - reach, x + reach, y + reach].map((v) => v.toFixed(1));
  const asked = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: `${space}:${layer}`, propertyName: properties,
    outputFormat: 'application/json', srsName: 'EPSG:3301', bbox: `${box.join(',')},EPSG:3301`,
  });
  return `${WFS}/${space}/ows?${asked.toString()}`;
}

/** Every line in a geometry's nested lists, a polygon's edges too; what is not one is left out. */
function linesOf(coordinates: unknown): Line[] {
  if (!Array.isArray(coordinates)) return [];
  const list = coordinates as unknown[];
  const point = (p: unknown): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
  if (list.length > 1 && list.every(point)) return [list.map(([x, y]) => [x, y] as const)];
  return list.some(point) ? [] : list.flatMap(linesOf);
}

/** Asks for all three at once. `now` has what has come so far, `whole` waits for the last one and never fails. */
export function askAround(at: Pick<AddressPick, 'x' | 'y'>, fetchFn: typeof fetch = fetch, signal?: AbortSignal): { now(): Around; whole: Promise<Around> } {
  const got: { -readonly [K in keyof Around]: Around[K] } = { ...NOTHING_AROUND };
  const ask = async (url: string, take: (features: readonly Feature[]) => void) => {
    const answer = await fetchJson<{ features?: unknown }>(url, fetchFn, signal, TIMEOUT_MS);
    if (answer && answer !== 404 && Array.isArray(answer.features)) take(answer.features as Feature[]);
  };
  const edges = (f: Feature) => linesOf(f.geometry?.coordinates);
  const all = Promise.allSettled([
    ask(urlOf('etak', 'e_501_tee_j', 'shape,nimetus,tyyp_tekst', at, REACH.streets), (features) => {
      got.streets = features.filter((f) => !PATHS.has(String(f.properties?.tyyp_tekst)))
        .map((f) => ({ name: typeof f.properties?.nimetus === 'string' ? f.properties.nimetus : null, lines: edges(f) }));
    }),
    ask(urlOf('etak', 'e_501_tee_a', 'shape', at, REACH.paved), (features) => { got.paved = features.flatMap(edges); }),
    ask(urlOf('kataster', 'ky_kehtiv', 'geom,siht1', at, REACH.plots), (features) => {
      got.roadLand = features.filter((f) => f.properties?.siht1 === ROAD_LAND).flatMap(edges);
    }),
  ]);
  return { now: () => ({ ...got }), whole: all.then(() => ({ ...got })) };
}

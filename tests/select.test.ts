import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fetchTileBuildings, pickBuilding, tileKeysFor } from '../src/state/select.ts';
import type { TileBuilding } from '../src/state/types.ts';

const bldg = (over: Partial<TileBuilding>): TileBuilding => ({
  etak: '999001',
  ehr: '199900001',
  ads: 'EE99900001',
  tyyp: 10,
  als: '2024',
  x: 500250,
  y: 6500250,
  h: 6.2,
  northDeg: 0,
  roofFaces: 2,
  size: [12, 6.2, 8],
  walls: [0, 0, 0, 1, 0, 0, 1, 3, 0],
  wallAo: [0.85, 0.85, 0.85],
  sokkel: [],
  roofs: [0, 3, 0, 1, 3, 0, 0.5, 5, 0],
  fascia: [],
  footprint: [[0, 0, 1, 0]],
  ...over,
});

describe('tile selection', () => {
  it('computes 1 cell inside a 500 m tile and adjacent cells near edges', () => {
    expect(tileKeysFor(500250, 6500250)).toEqual([[1000, 13000]]);
    expect(tileKeysFor(500010, 6500250)).toEqual([[1000, 13000], [999, 13000]]);
    expect(tileKeysFor(500490, 6500495)).toEqual([[1000, 13000], [1001, 13000], [1000, 13001], [1001, 13001]]);
    // a wider look round, for the snow globe
    expect(tileKeysFor(500060, 6500250, 70)).toEqual([[1000, 13000], [999, 13000]]);
    expect(tileKeysFor(500060, 6500060, 70)).toHaveLength(4);
  });

  it('matches by ehrCode, then adsOid, then nearest within 15 m', () => {
    const a = bldg({ ehr: '199900001', ads: 'EE99900001', x: 500250, y: 6500250 });
    const b = bldg({ ehr: '199900002', ads: 'ME99900002', tyyp: 20, x: 500253, y: 6500250 });
    expect(pickBuilding([b, a], { ehrCode: '199900001', adsOid: '', x: 500254, y: 6500250 })).toBe(a);
    expect(pickBuilding([b, a], { ehrCode: '', adsOid: 'EE99900001', x: 500254, y: 6500250 })).toBe(a);
    expect(pickBuilding([b, a], { ehrCode: '', adsOid: '', x: 500252, y: 6500250 })).toBe(a);
    expect(pickBuilding([a], { ehrCode: '', adsOid: '', x: 500300, y: 6500250 })).toBeNull();
  });

  it('finds the building of a home in it by the first half of its number, however far its middle is', () => {
    const near = bldg({ ehr: '199900002', ads: 'EE99900002', x: 500270, y: 6500250 });
    const front = bldg({ ehr: '199900001', x: 500250, y: 6500250 });
    const back = bldg({ ehr: '199900001-2', ads: '', x: 500290, y: 6500250 });
    const home = { ehrCode: '199900001-3033345', adsOid: 'ER99900003' };
    expect(pickBuilding([near, front], { ...home, x: 500272, y: 6500250 })).toBe(front);
    expect(pickBuilding([near, front, back], { ...home, x: 500280, y: 6500250 })).toBe(back);
    // the part that it stands in, not a short one whose middle is nearer
    const long = bldg({ ehr: '199900001', x: 500250, y: 6500250, size: [40, 6, 8] });
    const short = bldg({ ehr: '199900001-2', ads: '', x: 500275, y: 6500250, size: [10, 6, 8] });
    expect(pickBuilding([short, long], { ...home, x: 500268, y: 6500250 })).toBe(long);
    const north = { ...long, northDeg: 90 };
    expect(pickBuilding([short, north], { ...home, x: 500250, y: 6500268 })).toBe(north);
    // the whole building's own number is not a part's
    expect(pickBuilding([near, back], { ehrCode: '199900001', adsOid: '', x: 500271, y: 6500250 })).toBe(near);
  });

  it('computes the small squares, also where a tall or long house reaches over more than half of one', () => {
    expect(tileKeysFor(500375, 6500375, 20, 'v2')).toEqual([[2001, 26001]]);
    expect(tileKeysFor(500260, 6500375, 20, 'v2')).toEqual([[2001, 26001], [2000, 26001]]);
    expect(tileKeysFor(500250, 6500250, 20, 'v2')).toEqual([[2001, 26001], [2000, 26001], [2001, 26000], [2000, 26000]]);
    expect(tileKeysFor(500375, 6500375, 130, 'v2')).toHaveLength(9);
  });

  it('gets from a small square what the large one says, in the very same numbers', async () => {
    const out = mkdtempSync(join(tmpdir(), 'geo3d-select-'));
    try {
      execFileSync('python3', ['-I', 'scripts/geo3d_tiles.py', '--fixture-set', out]);
      const asked: string[] = [];
      const fetchFn = ((url: string) => {
        const key = url.replace('/api/eelvaade/', '');
        asked.push(key);
        try {
          return Promise.resolve(new Response(gunzipSync(readFileSync(join(out, `${key}.json.gz`)))));
        } catch {
          return Promise.resolve(new Response('{}', { status: 404 }));
        }
      }) as typeof fetch;
      // near the edge, so that the square beside is asked for too; the house reaches into that one
      const at = { x: 500264, y: 6500275 };
      const large = await fetchTileBuildings(at, fetchFn);
      const small = await fetchTileBuildings(at, fetchFn, undefined, undefined, undefined, 'v2');
      expect(asked).toEqual(['v1/1000_13000', 'v2/2001_26001', 'v2/2000_26001']);
      expect(large.buildings).toHaveLength(2);
      // whole centimetres have no -0, and none is seen in a shape
      const plus = (b: TileBuilding) => JSON.parse(JSON.stringify(b)) as TileBuilding;
      expect(small).toEqual({ whole: true, beside: [{ x: 500250, y: 6500250, size: [12, 0, 8], northDeg: 0 }], buildings: large.buildings.map((b) => ({ ...plus(b), wallAo: [], footprint: [] })) });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('asks the large tile where the small square of the point is missing', async () => {
    const asked: string[] = [];
    const fetchFn = ((url: string) => {
      asked.push(url.replace('/api/eelvaade/', ''));
      return Promise.resolve(url.includes('/v1/') ? new Response('{"buildings":[{"ehr":"1"}]}') : new Response('{}', { status: 404 }));
    }) as typeof fetch;
    const { buildings, whole } = await fetchTileBuildings({ x: 500375, y: 6500375 }, fetchFn, undefined, undefined, undefined, 'v2');
    expect([asked, buildings.map((b) => b.ehr), whole]).toEqual([['v2/2001_26001', 'v1/1000_13000'], ['1'], true]);
  });

  it('waits for all the small squares of one large tile as long as it was told to', async () => {
    const silent = ((_: string, init?: RequestInit) => new Promise((_done, fail) => {
      init?.signal?.addEventListener('abort', () => { fail(new Error('too late')); });
    })) as typeof fetch;
    const began = performance.now();
    // all four at the middle of a large tile: with the usual wait this would take six seconds
    expect(await fetchTileBuildings({ x: 500250, y: 6500250 }, silent, undefined, undefined, 30, 'v2')).toEqual({ buildings: [], beside: [], whole: false });
    expect(performance.now() - began).toBeLessThan(2000);
  });
});

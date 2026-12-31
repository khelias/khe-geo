import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { compare } from '../scripts/geo3d-compare.mjs';

it('passes a set as it is built, and tells of a corner that is off and of a house that is missing', () => {
  const out = mkdtempSync(join(tmpdir(), 'geo3d-compare-'));
  try {
    execFileSync('python3', ['-I', 'scripts/geo3d_tiles.py', '--fixture-set', out]);
    assert.deepEqual(compare(out), { looked: 2, wrong: [] });
    const file = join(out, 'v2', '2001_26001.json.gz');
    const whole = JSON.parse(gunzipSync(readFileSync(file)));
    const put = (buildings) => writeFileSync(file, gzipSync(JSON.stringify({ ...whole, buildings })));
    const [main, shed] = whole.buildings;
    put([{ ...main, p: main.p.with(0, main.p[0] + 1) }, shed]);
    assert.match(compare(out).wrong.join(), /v2\/2001_26001 does not hold what v1\/1000_13000/);
    put([main]);
    assert.equal(compare(out).wrong.length, 1);
    put([main, shed]);
    assert.deepEqual(compare(out).wrong, []);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it('tells of a block whose roof reaches into the next square, which does not say so', () => {
  const out = mkdtempSync(join(tmpdir(), 'geo3d-compare-'));
  const plain = { ads: '', tyyp: 10, als: '', h: 6, northDeg: 0, roofFaces: 1 };
  const shape = { walls: [], sokkel: [], roofs: [], fascia: [], wallAo: [], footprint: [] };
  const house = { etak: '1', ehr: '1', ...plain, x: 500220, y: 6500375, size: [8, 6, 8] };
  const block = { etak: '2', ehr: '2', ...plain, x: 500270, y: 6500375, size: [80, 6, 12] };
  const put = (key, tile) => writeFileSync(join(out, `${key}.json.gz`), gzipSync(JSON.stringify(tile)));
  const packed = (b) => ({ ...b, n: [0, 0, 0, 0], p: [], i: [] });
  const box = (b) => [b.x, b.y, b.size[0], b.size[2], b.northDeg];
  try {
    for (const form of ['v1', 'v2']) mkdirSync(join(out, form));
    put('v1/1000_13000', { buildings: [house, block].map((b) => ({ ...b, ...shape })) });
    for (const key of ['v2/2000_26000', 'v2/2001_26000']) put(key, { buildings: [], beside: [] });
    put('v2/2001_26001', { buildings: [packed(block)], beside: [] });
    put('v2/2000_26001', { buildings: [packed(house)], beside: [box(block)] });
    assert.deepEqual(compare(out), { looked: 2, wrong: [] });
    put('v2/2000_26001', { buildings: [packed(house)], beside: [] });
    assert.match(compare(out).wrong.join(), /^1 1 500220 6500375 has other roofs around it in v2$/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

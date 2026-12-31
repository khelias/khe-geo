import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
// Whether a link opens the same house from the small packed squares (v2) as from the large ones (v1), for every building of a set
// that scripts/geo3d_tiles.py has built. A set that fails is not uploaded (tiles.yml): links that people have sent open the same
// house for ever.
//
// Usage: node scripts/geo3d-compare.mjs OUT
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { unpack } from '../src/state/packed.ts';
import { EDGE_MARGIN_M, HOME_MARGIN_M, matchBuilding, pickBuilding, tileKeysFor } from '../src/state/select.ts';

const PARTS = ['walls', 'sokkel', 'roofs', 'fascia'];
/** How many differences are told one by one. */
const TOLD = 20;

const tilesIn = (dir) => readdirSync(dir).filter((name) => name.endsWith('.json.gz'));
const read = (dir, name) => JSON.parse(gunzipSync(readFileSync(join(dir, name))));
const cellOf = ({ x, y }, side) => `${String(Math.floor(x / side))}_${String(Math.floor(y / side))}`;
/** What the shapes are looked up by, without the shapes: all of Estonia fits into memory. */
const plain = (b) => Object.fromEntries(Object.entries(b).filter(([k]) => !PARTS.includes(k) && k !== 'wallAo' && k !== 'footprint'));
/** -0 is 0 here, as it is for whoever draws it. */
const sameNumbers = (a, b) => a.length === b.length && a.every((v, k) => v === b[k]);
const sameBuilding = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b)) && PARTS.every((part) => sameNumbers(a[part], b[part]));
/** How far the snow globe looks round a house: the most that its glass reaches (khe-kuul's `glassRadius`). */
/** and how much further its trees are told from the roofs around: a little less than the builder's BESIDE_M */
const ROOFS_M = 4;
const glass = ({ size: [w, h, d] }) => Math.max(EDGE_MARGIN_M, Math.hypot(w, d) / 2 / 0.68, h / 0.86);

/** The differences between the two forms in `out`, in words, and how many buildings were looked up. */
export function compare(out) {
  const wrong = [];
  const [v1, v2] = [join(out, 'v1'), join(out, 'v2')];
  const large = new Map();
  const small = new Map();
  /** the boxes of the buildings that reach into a small square from another one */
  const beside = new Map();
  for (const name of tilesIn(v1)) {
    const whole = read(v1, name).buildings;
    const light = new Map(whole.map((b) => [b, plain(b)]));
    // in the order of the tile itself: of two that fit as well the first is taken
    large.set(name.slice(0, -'.json.gz'.length), [...light.values()]);
    const [tx, ty] = name.split(/[_.]/).map(Number);
    const filled = Map.groupBy(whole, (b) => cellOf(b, 250));
    // an empty one too: it takes the place of what an earlier set had there
    for (const cell of [0, 1].flatMap((i) => [0, 1].map((j) => `${String(tx * 2 + i)}_${String(ty * 2 + j)}`))) {
      const buildings = filled.get(cell) ?? [];
      let packed = [];
      try {
        const square = read(v2, `${cell}.json.gz`);
        packed = square.buildings.map(unpack);
        beside.set(cell, square.beside.map(([x, y, w, d, northDeg]) => ({ x, y, size: [w, 0, d], northDeg })));
      } catch (e) {
        wrong.push(`v2/${cell}: ${e.message}`);
      }
      if (packed.length !== buildings.length || !buildings.every((b, k) => sameBuilding(b, packed[k]))) wrong.push(`v2/${cell} does not hold what v1/${name} does`);
      small.set(cell, buildings.map((b) => light.get(b)));
    }
  }
  const extra = tilesIn(v2).length - small.size;
  if (extra !== 0) wrong.push(`v2 has ${String(extra)} more squares than four for each of v1`);

  const id = (b) => (b ? `${b.etak} ${b.ehr} ${String(b.x)} ${String(b.y)}` : 'none');
  const inTiles = (from, form, at, margin) => tileKeysFor(at.x, at.y, margin, form).flatMap(([tx, ty]) => from.get(`${String(tx)}_${String(ty)}`) ?? []);
  const round = (form, at, margin) => inTiles(form === 'v1' ? large : small, form, at, margin);
  const boxed = (b) => [b.x, b.y, b.size[0], b.size[2], b.northDeg].join(' ');
  let looked = 0;
  for (const buildings of large.values()) {
    for (const b of buildings) {
      looked += 1;
      const at = { adsOid: '', x: Math.round(b.x), y: Math.round(b.y) };
      const chosen = (form, ehrCode) => {
        const near = round(form, at, ehrCode.includes('-') ? HOME_MARGIN_M : EDGE_MARGIN_M);
        const pick = { ...at, ehrCode };
        // as the globe does it: by the number, else the one with that very middle, else the nearest
        return id(matchBuilding(near, pick) ?? near.find((o) => Math.round(o.x) === at.x && Math.round(o.y) === at.y) ?? pickBuilding(near, pick));
      };
      for (const code of new Set(['', b.ehr])) {
        const [one, other] = [chosen('v1', code), chosen('v2', code)];
        if (one !== other) wrong.push(`a link to ${id(b)} ${code ? 'by its number' : 'by its middle'} opens ${one} from v1 and ${other} from v2`);
      }
      const reach = glass(b);
      const inGlass = (form) => round(form, b, reach).filter((o) => Math.hypot(o.x - b.x, o.y - b.y) <= reach).map(id).sort().join();
      if (inGlass('v1') !== inGlass('v2')) wrong.push(`${id(b)} has other neighbours in v2`);
      const roofs = (all) => [...new Set(all.filter((o) => Math.hypot(o.x - b.x, o.y - b.y) - Math.hypot(o.size[0], o.size[2]) / 2 <= reach + ROOFS_M).map(boxed))].sort().join();
      if (roofs(round('v1', b, reach)) !== roofs([...round('v2', b, reach), ...inTiles(beside, 'v2', b, reach)])) wrong.push(`${id(b)} has other roofs around it in v2`);
    }
  }
  return { looked, wrong };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [out] = process.argv.slice(2);
  if (!out) {
    console.error('usage: node scripts/geo3d-compare.mjs OUT');
    process.exit(2);
  }
  const { looked, wrong } = compare(out);
  for (const line of wrong.slice(0, TOLD)) console.error(`geo3d-compare: ${line}`);
  console.log(`geo3d-compare: ${String(looked)} buildings looked up, ${String(wrong.length)} differences`);
  // none at all is no set that was compared
  process.exit(wrong.length > 0 || looked === 0 ? 1 : 0);
}

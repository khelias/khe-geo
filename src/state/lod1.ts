import { earclip } from '../house/roof.ts';
import { extractFacts, type EhrBuildingPayload } from './ehr.ts';
import { wholeCode } from './select.ts';
import type { AddressPick, EhrFacts, PreviewModel, TileBuilding } from './types.ts';

function cleanRing2(ring: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of ring) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.05) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05) out.pop();
    else break;
  }
  return out;
}

/** Builds a v3-compatible LoD1 extruded fallback model from EHR `buildingData` footprint + height/floors. */
export function buildLod1Fallback(shortAddress: string, facts: EhrFacts): PreviewModel | null {
  if (!facts.footprintRing) return null;
  const ring = cleanRing2(facts.footprintRing);
  if (ring.length < 3) return null;

  const h = facts.heightM ?? (facts.floors ? facts.floors * 3.0 + 1.2 : 5.2);
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const cx = 0.5 * (Math.min(...xs) + Math.max(...xs));
  const cy = 0.5 * (Math.min(...ys) + Math.max(...ys));

  // Dominant edge orientation
  const bins = new Map<number, number>();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1) continue;
    const ang = ((Math.atan2(b[1] - a[1], b[0] - a[0]) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
    const deg = Math.round((ang * 180) / Math.PI) % 90;
    bins.set(deg, (bins.get(deg) ?? 0) + len);
  }
  let northDeg = 0;
  let bestLen = -1;
  for (const [deg, len] of bins) {
    if (len > bestLen) { bestLen = len; northDeg = deg; }
  }
  const theta = -(northDeg * Math.PI) / 180;
  const ct = Math.cos(theta);
  const st = Math.sin(theta);

  const rot: [number, number][] = ring.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    return [dx * ct - dy * st, dx * st + dy * ct];
  });
  // Ensure CCW in XY
  let area2 = 0;
  for (let i = 0; i < rot.length; i++) {
    const a = rot[i];
    const b = rot[(i + 1) % rot.length];
    if (a && b) area2 += a[0] * b[1] - b[0] * a[1];
  }
  if (area2 < 0) rot.reverse();

  const rxs = rot.map((p) => p[0]);
  const rys = rot.map((p) => p[1]);
  const mx = 0.5 * (Math.min(...rxs) + Math.max(...rxs));
  const my = 0.5 * (Math.min(...rys) + Math.max(...rys));
  const pts: [number, number][] = rot.map(([x, y]) => [x - mx, y - my]);

  const walls: number[] = [];
  const wallAo: number[] = [];
  const sokkel: number[] = [];
  const roofs: number[] = [];
  const fascia: number[] = [];
  const footprint: [number, number, number, number][] = [];

  const r = (v: number) => Math.round(v * 100) / 100;
  const push3 = (arr: number[], x: number, y: number, z: number) => { arr.push(r(x), r(y), r(z)); };

  const roofH = Math.max(2.6, h - 0.18);
  const topH = roofH + 0.22;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (!a || !b) continue;
    const [ax, ay] = a;
    const [bx, by] = b;
    footprint.push([r(ax), r(-ay), r(bx), r(-by)]);

    // Wall quad (Three.js: X=x, Y=height, Z=-y)
    push3(walls, ax, 0, -ay); wallAo.push(0.84);
    push3(walls, bx, 0, -by); wallAo.push(0.84);
    push3(walls, bx, roofH, -by); wallAo.push(0.80);
    push3(walls, ax, 0, -ay); wallAo.push(0.84);
    push3(walls, bx, roofH, -by); wallAo.push(0.80);
    push3(walls, ax, roofH, -ay); wallAo.push(0.80);

    // Outward 2D normal for proud sokkel & coping fascia
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = dy / len;
    const ny = -dx / len;
    const sx = nx * 0.03;
    const sy = ny * 0.03;
    push3(sokkel, ax + sx, 0, -(ay + sy));
    push3(sokkel, bx + sx, 0, -(by + sy));
    push3(sokkel, bx + sx, 0.28, -(by + sy));
    push3(sokkel, ax + sx, 0, -(ay + sy));
    push3(sokkel, bx + sx, 0.28, -(by + sy));
    push3(sokkel, ax + sx, 0.28, -(ay + sy));

    const fx = nx * 0.10;
    const fy = ny * 0.10;
    push3(fascia, ax + fx, roofH, -(ay + fy));
    push3(fascia, bx + fx, roofH, -(by + fy));
    push3(fascia, bx + fx, topH, -(by + fy));
    push3(fascia, ax + fx, roofH, -(ay + fy));
    push3(fascia, bx + fx, topH, -(by + fy));
    push3(fascia, ax + fx, topH, -(ay + fy));
  }

  for (const [ia, ib, ic] of earclip(pts)) {
    const a = pts[ia];
    const b = pts[ib];
    const c = pts[ic];
    if (!a || !b || !c) continue;
    push3(roofs, a[0], topH, -a[1]);
    push3(roofs, b[0], topH, -b[1]);
    push3(roofs, c[0], topH, -c[1]);
  }

  const sizeX = Math.round((Math.max(...rxs) - Math.min(...rxs)) * 10) / 10;
  const sizeZ = Math.round((Math.max(...rys) - Math.min(...rys)) * 10) / 10;
  return {
    source: 'ehr-lod1',
    shortAddress,
    northDeg,
    height: Math.round(topH * 10) / 10,
    roofFaces: 1,
    size: [sizeX, Math.round(topH * 10) / 10, sizeZ],
    walls,
    wallAo,
    sokkel,
    roofs,
    fascia,
    footprint,
  };
}

/** The register's outline with a flat roof, as a building of the tiles, for a house that the state's 3D shapes do not have. */
export function fromRegister(pick: AddressPick, record: EhrBuildingPayload | null): TileBuilding | null {
  const facts = record && extractFacts(record);
  const m = facts && buildLod1Fallback(pick.shortAddress, facts);
  if (!m) return null;
  // its middle, as in the tiles; the address may point at its door
  const middle = (i: 0 | 1) => {
    const along = (facts.footprintRing ?? []).map((p) => p[i]);
    return (Math.min(...along) + Math.max(...along)) / 2;
  };
  const { northDeg, roofFaces, size, walls, wallAo, sokkel, roofs, fascia, footprint } = m;
  const code = wholeCode(pick.ehrCode);
  return {
    etak: code, ehr: code, ads: pick.adsOid, tyyp: 10, als: '', x: middle(0), y: middle(1), h: m.height,
    northDeg, roofFaces, size, walls, wallAo, sokkel, roofs, fascia, footprint,
  };
}

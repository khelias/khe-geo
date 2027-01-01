import { describe, expect, it } from 'vitest';
import type { Chimney } from '../src/house/house.ts';
import { MOST, toggleChimney } from '../src/house/repair.ts';
import { fetchFound, measuredChimneys } from '../src/state/found.ts';

const answering = (squares: Record<string, unknown>) => ((url: string) => {
  const key = url.split('/').at(-1) ?? '';
  return Promise.resolve(key in squares ? new Response(JSON.stringify(squares[key])) : new Response('{}', { status: 404 }));
}) as typeof fetch;

const AT = [500250, 6500250, 12];
const on = (etak: string) => ({ etak, x: 500250, y: 6500250, northDeg: 12 });

describe('what was measured on a house', () => {
  it('comes from every square that the place is near to', async () => {
    const found = await fetchFound({ x: 500495, y: 6500250 }, answering({
      '1000_13000': { homes: { a: { at: AT, chimneys: [[1, 6, 2, 0.9]] } } }, '1001_13000': { homes: { b: { at: AT, chimneys: [] } } },
    }));
    expect(measuredChimneys(found, on('a'))).toEqual({ from: 'laser', value: [{ x: 1, y: 6, z: 2, up: 0.9 }] });
    expect(measuredChimneys(found, on('b'))).toEqual({ from: 'laser', value: [] });
  });

  it('is not known where nobody has measured, where no answer came, or where it makes no sense', async () => {
    const place = { x: 500250, y: 6500250 };
    expect(measuredChimneys(await fetchFound(place, answering({})), on('a'))).toBeNull();
    expect(measuredChimneys(await fetchFound(place, () => Promise.reject(new Error('down'))), on('a'))).toBeNull();
    for (const chimneys of [undefined, 3, [[1, 2, 3]], [[1, 2, 3, 'x']]]) expect(measuredChimneys({ a: { at: AT, chimneys } }, on('a'))).toBeNull();
  });

  it('is not known of a house that lies otherwise in its tile than it did, and is no more than an order can tell of', () => {
    const found = { a: { at: AT, chimneys: Array.from({ length: 6 }, (_, i) => [i, 6, 0, 1]) } };
    expect(measuredChimneys(found, on('a'))?.value).toHaveLength(MOST.chimneys);
    for (const moved of [{ x: 500251 }, { y: 6500249 }, { northDeg: 102 }]) expect(measuredChimneys(found, { ...on('a'), ...moved })).toBeNull();
    expect(measuredChimneys({ a: { chimneys: [] } }, on('a'))).toBeNull();
  });

  it('is asked as far round the place as the tiles are', async () => {
    const asked: string[] = [];
    const note = ((url: string) => { asked.push(url.split('/').at(-1) ?? ''); return Promise.resolve(new Response('{}', { status: 404 })); }) as typeof fetch;
    await fetchFound({ x: 500460, y: 6500250 }, note);
    await fetchFound({ x: 500460, y: 6500250 }, note, undefined, 80);
    expect(asked).toEqual(['1000_13000', '1000_13000', '1001_13000']);
  });

  it('does not say that there is no chimney when the laser flew before the house was finished', () => {
    const found = { bare: { year: 2023, at: AT, chimneys: [] }, one: { year: 2023, at: AT, chimneys: [[1, 6, 2, 0.9]] } };
    expect(measuredChimneys(found, on('bare'), 2026)).toBeNull();
    expect(measuredChimneys(found, on('bare'), 2023)).toBeNull();
    expect(measuredChimneys(found, on('bare'), 1975)).toEqual({ from: 'laser', value: [] });
    expect(measuredChimneys(found, on('one'), 2026)?.value).toHaveLength(1);
  });
});

describe('a touch on the roof', () => {
  const one: Chimney = { x: 2, y: 6, z: 0, up: 1.3 };
  it('takes the chimney that is there, and puts one where there is none', () => {
    expect(toggleChimney([one], { x: 2.5, y: 7, z: 0.3 })).toEqual([]);
    expect(toggleChimney([one], { x: -2, y: 5.5, z: 1 })).toEqual([one, { x: -2, y: 5.5, z: 1, up: 0.95 }]);
  });
  it('puts no more than an order can tell of, but still takes one', () => {
    const all = Array.from({ length: MOST.chimneys }, (_, i) => ({ ...one, x: i * 2 }));
    expect(toggleChimney(all, { x: -3, y: 6, z: 0 })).toBeNull();
    expect(toggleChimney(all, { x: 2, y: 6, z: 0 })).toHaveLength(MOST.chimneys - 1);
  });
});

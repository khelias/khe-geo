import { describe, expect, it } from 'vitest';
import { house } from '../src/house/fixture.ts';
import { facadeOf } from '../src/house/facade.ts';
import { first, houseOf, usualChimneys, type Chimney, type Known, type Plan } from '../src/house/house.ts';
import { NO_CHANGES, standing, USUAL, WINDOWS } from '../src/house/shape.ts';

const home = { year: 1938, floors: 1, rooms: 3, net: 80, attached: false };
const b = house();
const plan = (over: Partial<Plan> = {}): Plan => ({
  facade: facadeOf(b, 0, null, home), seed: b.etak, kind: USUAL, floors: 1, townHeat: false, seenFrom: [0.6, 0.8], ...over,
});
const measured = (...value: Chimney[]): Known<Chimney[]> => ({ from: 'laser', value });
const asIs = { windows: null, door: 1.1 };

describe('where a thing is known from', () => {
  it('takes the word of the first source that knows, and that there is none is a word too', () => {
    const [none, one] = [measured(), { from: 'guess', value: [{ x: 0, y: 6, z: 0, up: 1 }] } satisfies Known<Chimney[]>];
    expect(first<readonly Chimney[]>(null, one)).toBe(one);
    expect(first<readonly Chimney[]>(none, one)).toBe(none);
    expect(first(null, null)).toBeNull();
  });
});

describe('the chimneys of a house', () => {
  it('has one on the ridge where nobody has measured, and none with heat from the town', () => {
    const { from, value } = houseOf(b, plan(), NO_CHANGES, asIs).chimneys;
    expect([from, value.length, value[0]?.y]).toEqual(['guess', 1, expect.closeTo(6.2)]);
    expect(houseOf(b, plan({ townHeat: true }), NO_CHANGES, asIs).chimneys).toEqual({ from: 'register', value: [] });
    expect(usualChimneys(house({ h: 21 }), false).value).toEqual([]);
  });

  it('has those that were measured, two or none, whatever the register says', () => {
    const two = measured({ x: -2, y: 6.2, z: 0, up: 1.2 }, { x: 3, y: 5, z: 1.5, up: 0.7 });
    expect(houseOf(b, plan({ chimneys: two, townHeat: true }), NO_CHANGES, asIs).chimneys).toBe(two);
    expect(houseOf(b, plan({ chimneys: measured() }), NO_CHANGES, asIs).chimneys.value).toEqual([]);
  });
});

describe('what is on the walls', () => {
  it('has the windows of its facade, or ones by equal steps, and a door that nobody has placed', () => {
    const on = houseOf(b, plan(), NO_CHANGES, asIs);
    expect(on.windows.some((w) => w.plan)).toBe(true);
    expect(on.floor).toBeGreaterThan(0);
    expect(standing(on.doors)).toHaveLength(1);
    const steps = houseOf(b, plan({ facade: null }), NO_CHANGES, asIs);
    expect(steps.windows.length).toBeGreaterThan(2);
    expect([steps.windows.some((w) => w.plan), 'floor' in steps]).toEqual([false, false]);
  });

  it('gives every window the kind that was picked for them all', () => {
    const on = houseOf(b, plan({ facade: null }), NO_CHANGES, { windows: 3, door: 1.1 });
    expect(on.windows.length).toBeGreaterThan(0);
    expect(new Set(on.windows.map((w) => w.own))).toEqual(new Set([WINDOWS[3]]));
  });
});

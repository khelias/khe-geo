import { describe, expect, it } from 'vitest';
import { house, withLowRoof } from '../src/house/fixture.ts';
import { bearingOf, frontOf, sideAt, type Side } from '../src/house/front.ts';
import { wallsOf } from '../src/house/shape.ts';
import { askAround, NOTHING_AROUND, type Around, type Line } from '../src/state/around.ts';

// the made-up house stands at 500250, 6500250 and is 12 m from west to east, so its sides look south, east, north and west
const at = (x: number, y: number) => [500250 + x, 6500250 + y] as const;
const eastWest = (y: number): Line => [at(-60, y), at(60, y)];
const northSouth = (x: number): Line => [at(x, -60), at(x, 60)];
const box = (x: number, y: number, w: number, h: number): Line => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h), at(x, y)];
const around = (over: Partial<Around>): Around => ({ ...NOTHING_AROUND, ...over });
const street = (name: string | null, line: Line) => ({ name, lines: [line] });
const [SOUTH, EAST, NORTH, WEST]: readonly Side[] = [0, 1, 2, 3];

describe('the front of a house', () => {
  it('looks to the street, whichever long side that is', () => {
    expect(frontOf(house(), around({ streets: [street('Männi tänav', eastWest(20))] }))?.side).toBe(NORTH);
    expect(frontOf(house(), around({ streets: [street('Männi tänav', eastWest(-20))] }))?.side).toBe(SOUTH);
  });

  it('looks to the street of its address before a nearer one, however its kind is written', () => {
    const streets = [street('Kase tänav', eastWest(-12)), street('Männi tänav', eastWest(30))];
    expect(frontOf(house(), around({ streets }), 'Männi tn 7a')?.side).toBe(NORTH);
    expect(frontOf(house(), around({ streets }), 'Kase tn 1')?.side).toBe(SOUTH);
    // one that is not on the map there, and a farm's name, leave the nearest
    for (const address of ['Kuuse tn 3', 'Männi', '']) expect(frontOf(house(), around({ streets }), address)?.side, address).toBe(SOUTH);
  });

  it('knows a street by the short form of its name, and not by another street of that name', () => {
    const front = (address: string, near: string, far: string) =>
      frontOf(house(), around({ streets: [street(near, eastWest(-12)), street(far, eastWest(30))] }), address)?.side;
    expect(front('F. Tuglase tn 5', 'Kase tänav', 'Friedebert Tuglase tänav')).toBe(NORTH);
    expect(front('Vahi põik 3', 'Vahi tänav', 'Vahi põik')).toBe(NORTH);
    expect(front('Põik tn 3', 'Vahi põik', 'Põik tänav')).toBe(NORTH);
  });

  it('is on a short side when paved ground and the road lead there', () => {
    const drive = around({ streets: [street(null, northSouth(25))], paved: [box(7, -3, 15, 6)], roadLand: [box(18, -60, 14, 120)] });
    expect(frontOf(house(), drive)?.side).toBe(EAST);
  });

  it('turns with the house', () => {
    const turned = house({ northDeg: 90 });
    // its long sides look east and west now
    expect(frontOf(turned, around({ streets: [street(null, northSouth(20))] }))?.bearing).toBeCloseTo(90);
    expect(frontOf(turned, around({ streets: [street(null, northSouth(-20))] }))?.bearing).toBeCloseTo(270);
  });

  it('has a door on that side, and is another side where low eaves leave no room for one', () => {
    const north = around({ streets: [street(null, eastWest(20))] });
    expect(frontOf(house(), north)?.door).toMatchObject({ nz: -1, z: -4 });
    // walls 2 m high to the north
    const low = house({ walls: house().walls.map((v, i, all) => (i % 3 === 1 && v === 3.2 && all[i + 1] === -4 ? 2 : v)) });
    const front = frontOf(low, north);
    expect(front?.side).not.toBe(NORTH);
    expect(front?.door).toBeTruthy();
  });

  it('has the door beside a low room that stands before the middle of the wall', () => {
    const low: number[][] = [[-1, 5.5, 1, 5.5], [1, 5.5, 1, 4], [-1, 4, -1, 5.5]];
    const room = low.flatMap(([x = 0, z = 0, u = 0, v = 0]) => [x, 0, z, u, 0, v, u, 2.2, v, x, 0, z, u, 2.2, v, x, 2.2, z]);
    const front = frontOf(house({ walls: [...house().walls, ...room] }), around({ streets: [street(null, eastWest(-20))] }));
    expect(front?.side).toBe(SOUTH);
    expect(Math.abs(front?.door.x ?? 0)).toBeGreaterThan(1.5);
  });

  it('is on one of the walls that were given, so that no window is drawn over it', () => {
    const walls = wallsOf(house());
    expect(walls).toContain(frontOf(house(), NOTHING_AROUND, '', walls)?.door.wall);
  });

  it('is found also when the map answers with more than anybody asked for', () => {
    const endless: Line = Array.from({ length: 300_000 }, (_, i) => at(100 + (i % 7), 100 + (i % 5)));
    expect(frontOf(house(), around({ paved: [endless], roadLand: [endless] }))).not.toBeNull();
  });

  it('is not guessed for a shed, a tower or a hut', () => {
    for (const over of [{ tyyp: 20 }, { h: 20 }, { size: [6, 3, 6] as [number, number, number] }]) expect(frontOf(house(over), NOTHING_AROUND)).toBeNull();
    expect(frontOf(withLowRoof(), NOTHING_AROUND)).not.toBeNull();
  });
});

describe('a bearing', () => {
  it('finds the same side again, also when the shape has come to be measured along its other axis', () => {
    for (const northDeg of [0, 17, 45, 89]) {
      for (const side of [SOUTH, EAST, NORTH, WEST] as Side[]) expect(sideAt({ northDeg }, bearingOf({ northDeg }, side))).toBe(side);
    }
    expect([0, 1, 2, 3].map((side) => Math.round(bearingOf({ northDeg: 0 }, side as Side)))).toEqual([180, 90, 0, 270]);
    const south = bearingOf({ northDeg: 89 }, sideAt({ northDeg: 89 }, bearingOf({ northDeg: 0 }, 0)));
    expect(Math.abs(south - 180)).toBeLessThan(2);
  });
});

describe('what is asked of the state\'s map', () => {
  const answers: Record<string, unknown> = {
    e_501_tee_j: { features: [
      { geometry: { type: 'LineString', coordinates: [at(0, 9), at(9, 9)] }, properties: { nimetus: 'Männi tänav', tyyp_tekst: 'Tänav' } },
      { geometry: { type: 'LineString', coordinates: [at(0, 1), at(9, 1)] }, properties: { nimetus: null, tyyp_tekst: 'Rada' } },
      { geometry: null, properties: null },
    ] },
    e_501_tee_a: { features: [{ geometry: { type: 'MultiPolygon', coordinates: [[box(0, 0, 4, 4), box(1, 1, 1, 1)]] } }] },
    ky_kehtiv: { features: [
      { geometry: { type: 'Polygon', coordinates: [box(20, 0, 9, 9)] }, properties: { siht1: 'TRANSPORDIMAA' } },
      { geometry: { type: 'Polygon', coordinates: [box(0, 0, 9, 9)] }, properties: { siht1: 'ELAMUMAA' } },
    ] },
  };
  const layer = (url: unknown) => Object.keys(answers).find((k) => String(url).includes(k)) ?? '';
  const fetchFn = ((url: unknown) => Promise.resolve(Response.json(answers[layer(url)]))) as typeof fetch;

  it('is streets without paths, the edges of paved ground and of the roads\' own plots', async () => {
    const got = await askAround({ x: 500250, y: 6500250 }, fetchFn).whole;
    expect(got.streets).toHaveLength(2);
    expect(got.streets?.[0]).toEqual({ name: 'Männi tänav', lines: [[at(0, 9), at(9, 9)]] });
    expect([got.paved?.length, got.roadLand]).toEqual([2, [box(20, 0, 9, 9)]]);
  });

  it('is there as it comes, and what fails or makes no sense is left out', async () => {
    let late: (answer: Response) => void = () => {};
    const some = ((url: unknown) => {
      if (layer(url) === 'e_501_tee_a') return new Promise<Response>((done) => { late = done; });
      if (layer(url) === 'ky_kehtiv') return Promise.resolve(new Response('<ows:ExceptionReport/>', { status: 200 }));
      return Promise.resolve(Response.json(answers.e_501_tee_j));
    }) as typeof fetch;
    const asked = askAround({ x: 500250, y: 6500250 }, some);
    expect(asked.now()).toEqual(NOTHING_AROUND);
    await new Promise((done) => setTimeout(done, 5));
    expect([asked.now().streets?.length, asked.now().paved, asked.now().roadLand]).toEqual([2, null, null]);
    late(Response.json({ features: 'none' }));
    expect(await asked.whole).toMatchObject({ paved: null, roadLand: null });
  });
});

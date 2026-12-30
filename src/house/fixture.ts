import type { TileBuilding } from '../state/types.ts';

/** A 12 x 8 m house, 3.2 m to the eaves, its gables 6.2 m high at x = -6 and 6; walls wound to face out. */
const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
const walls = [
  ...quad([-6, 0, 4], [6, 0, 4], [6, 3.2, 4], [-6, 3.2, 4]),
  ...quad([6, 0, -4], [-6, 0, -4], [-6, 3.2, -4], [6, 3.2, -4]),
  ...quad([6, 0, 4], [6, 0, -4], [6, 3.2, -4], [6, 3.2, 4]),
  ...[6, 3.2, 4, 6, 3.2, -4, 6, 6.2, 0],
  ...quad([-6, 0, -4], [-6, 0, 4], [-6, 3.2, 4], [-6, 3.2, -4]),
  ...[-6, 3.2, -4, -6, 3.2, 4, -6, 6.2, 0],
];

const roofs = [
  ...quad([-6, 3.2, 4], [6, 3.2, 4], [6, 6.2, 0], [-6, 6.2, 0]),
  ...quad([6, 3.2, -4], [-6, 3.2, -4], [-6, 6.2, 0], [6, 6.2, 0]),
];

/** What the building register might say of it. */
export const record = { ehitis: {
  ehitiseAndmed: { esmaneKasutus: '1938' }, ehitisePohiandmed: { maxKorrusteArv: '2', ehitisalunePind: '96.4' },
  ehitiseTehnilisedNaitajad: { tehnilineNaitaja: [{ klNimetus: 'Välisseina välisviimistluse materjal', nimetus: 'Puit (vooder)' }, { klNimetus: 'Katusekatte materjal', nimetus: 'plekk' }, { klNimetus: 'Katusekatte materjal', nimetus: 'eterniit' }] },
} };

export const house = (over: Partial<TileBuilding> = {}): TileBuilding => ({
  etak: '999001', ehr: '199900001', ads: 'EE99900001', tyyp: 10, als: '2024', x: 500250, y: 6500250, h: 6.2,
  northDeg: 0, roofFaces: 2, size: [12, 6.2, 8], walls, wallAo: [], sokkel: [], roofs, fascia: [], footprint: [], ...over,
});

/** The same house with a flat roof 2.7 m high beside its right end, 4 m wide from the front to two metres off the back, closed to the ground as the state's shapes are. */
export const withLowRoof = (over: Partial<TileBuilding> = {}): TileBuilding => house({
  size: [16, 6.2, 8],
  walls: [
    ...walls.slice(0, 36),
    ...quad([6, 0, -2], [6, 0, -4], [6, 3.2, -4], [6, 3.2, -2]),
    ...quad([6, 2.7, 4], [6, 2.7, -2], [6, 3.2, -2], [6, 3.2, 4]),
    ...walls.slice(54),
    ...quad([6, 0, 4], [10, 0, 4], [10, 2.7, 4], [6, 2.7, 4]),
    ...quad([10, 0, 4], [10, 0, -2], [10, 2.7, -2], [10, 2.7, 4]),
    ...quad([10, 0, -2], [6, 0, -2], [6, 2.7, -2], [10, 2.7, -2]),
  ],
  roofs: [...roofs, ...quad([6, 2.7, 4], [10, 2.7, 4], [10, 2.7, -2], [6, 2.7, -2])],
  ...over,
});

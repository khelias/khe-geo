// One description of a house: what stands on it, for a page that only has to draw it. Each thing that can be known has its
// readers, asked in order of trust (`first`); a rule that guesses is the last one. A new thing is a field of `House` with a
// reader, a new source of a thing one more reader before the guess.
import type { Facade } from './facade.ts';
import { NO_FACTS } from './register.ts';
import {
  arranged, chimneyOf, doorsOf, eavesOf, ordinary, same, standing, storeyOf, wallsOf, windowsOf, type Changes, type Fittings, type WindowKind, type WindowSpot,
} from './shape.ts';
import type { TileBuilding } from '../state/types.ts';

/** Where a thing is known from, the surest first. */
export type From = 'buyer' | 'laser' | 'photo' | 'register' | 'guess';
/** What a source says of a thing. That there is none is said too, by an empty list: a source that does not know gives null instead. */
export interface Known<T> {
  from: From;
  value: T;
}
/** The word of the first source that knows, whole: two sources are never mixed. */
export const first = <T>(...said: readonly (Known<T> | null)[]): Known<T> | null => said.find((s) => s !== null) ?? null;

/** A chimney by the place where it comes through the roof, and how high it stands over that. */
export interface Chimney {
  x: number;
  y: number;
  z: number;
  up: number;
}

export interface House extends Fittings {
  chimneys: Known<readonly Chimney[]>;
}

/** How high one stands that nobody has measured. */
export const CHIMNEY_M = 0.95;

type Shape = Pick<TileBuilding, 'walls' | 'roofs' | 'size' | 'h' | 'tyyp'>;

/** With heat from the town there is none, else one on the ridge, where a house of its size has one. */
export function usualChimneys(b: Shape, townHeat: boolean): Known<readonly Chimney[]> {
  if (townHeat) return { from: 'register', value: [] };
  const at = chimneyOf(b, NO_FACTS);
  return { from: 'guess', value: at ? [{ x: at[0], y: at[1], z: at[2], up: CHIMNEY_M }] : [] };
}

/** What a house is thought out from, all of it turned as `shape` is. */
export interface Plan {
  /** the windows of such a house; null where nobody has a guess: then they go by equal steps, shuffled by `seed` */
  facade: Facade | null;
  seed: string;
  /** the kind that its windows have, and the storeys that the register counts */
  kind: WindowKind;
  floors: number | null;
  townHeat: boolean;
  /** the way the house is seen from, for a door that nobody has a place for */
  seenFrom: readonly [x: number, z: number];
  /** what was measured of its chimneys */
  chimneys?: Known<readonly Chimney[]> | null;
}

/** What goes for all of the house, as its buyer has picked it. */
export interface Picked {
  /** a place in `WINDOWS`, null for the house's own */
  windows: number | null;
  /** the width of the front door, metres */
  door: number;
}

/** The changes with every window of the kind that was chosen for them all, and then those that have their own. A cellar's, a
 * staircase's, a small one and a garage door stay as they are. */
export function withKinds(changes: Changes, windows: number | null, drawn: readonly WindowSpot[], common: WindowKind): Changes {
  if (windows === null) return changes;
  // one with its own does not stand in the others' way as it would have been
  const rest = drawn.filter((w) => !w.plan?.fixed).map((w) => ordinary(w, common)).filter((w) => !changes.panes.some((p) => same(p, w, 0.6, 0.6)));
  return { ...changes, panes: [...rest.map((w) => ({ ...w, kind: windows })), ...changes.panes] };
}

/** All windows a planned house may have, the added ones too: one may have room only once the others are of the chosen kind. */
export const everyPlace = (planned: readonly WindowSpot[], { added }: Pick<Changes, 'added'>): WindowSpot[] =>
  [...planned, ...added.map((w) => ({ ...w, lit: false, ground: false }))];

/** The house as its sources and its buyer have it. */
export function houseOf(shape: Shape, { facade, seed, kind, floors, townHeat, seenFrom: [x, z], chimneys = null }: Plan, changes: Changes, picked: Picked): House {
  const walls = wallsOf(shape);
  const doors = doorsOf(walls, changes, x, z, [picked.door]);
  const storey = facade?.storey ?? storeyOf(eavesOf(walls), floors);
  const place = (to: Changes) => (facade ? arranged(facade, walls, standing(doors), kind, to) : windowsOf({ ...shape, etak: seed }, walls, storey, standing(doors), kind, to));
  const usual = place(changes);
  // the places are the house's own, whatever kind of window is on them
  const windows = picked.windows === null ? usual : place(withKinds(changes, picked.windows, facade ? everyPlace(facade.windows, changes) : usual, kind));
  return {
    walls, doors, windows, storey, kind, ...(facade && { floor: facade.floor, planned: facade.windows }),
    chimneys: first(chimneys) ?? usualChimneys(shape, townHeat),
  };
}

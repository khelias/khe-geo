import type { Areas } from './canopy.ts';
import { extractFacts, toPosNum, type EhrBuildingPayload } from '../state/ehr.ts';

export type Finish = 'wood' | 'plaster' | 'brick' | 'stone';

/** What the public building register knows of how a house looks; null where it says nothing. */
export interface HouseFacts {
  finish: Finish | null;
  /** what lies on the roof: tin, sheets such as eternit, tiles or bitumen */
  cover: 'tin' | 'sheet' | 'tile' | 'bitumen' | null;
  /** a roof of reed or straw */
  thatch: boolean;
  floors: number | null;
  /** when it was taken into use */
  year: number | null;
  /** heated from the town's network, so no chimney of its own */
  townHeat: boolean;
}

export const NO_FACTS: HouseFacts = { finish: null, cover: null, thatch: false, floors: null, year: null, townHeat: false };

/** The register's own words for one kind of technical detail, which may have several. */
function detailsOf(payload: EhrBuildingPayload, kind: string): string[] {
  const raw = payload.ehitis?.ehitiseTehnilisedNaitajad?.tehnilineNaitaja ?? [];
  const features = Array.isArray(raw) ? raw : [raw];
  return [...new Set(features.flatMap((f) => (f.klNimetus === kind && f.nimetus ? [f.nimetus.trim().toLowerCase()] : [])))];
}
const [FINISH, WALL, ROOF] = ['Välisseina välisviimistluse materjal', 'Välisseina liik', 'Katusekatte materjal'];

export function readFacts(payload: EhrBuildingPayload | null): HouseFacts {
  if (!payload?.ehitis) return NO_FACTS;
  const of = (kind: string) => detailsOf(payload, kind).join(' ');
  const finish = (text: string): Finish | null =>
    /puit|laud|palk/.test(text) ? 'wood' : /tellis/.test(text) ? 'brick' : /krohv/.test(text) ? 'plaster' : /kivi/.test(text) ? 'stone' : null;
  const roof = of(ROOF);
  const { floors, firstUseYear } = extractFacts(payload);
  return {
    finish: finish(of(FINISH)) ?? finish(of(WALL)),
    cover: /plekk/.test(roof) ? 'tin' : /eterniit|plaatmaterjal/.test(roof) ? 'sheet' : /katusekivi/.test(roof) ? 'tile' : /bituumen|rullmaterjal/.test(roof) ? 'bitumen' : null,
    thatch: /roog|põhk|õlg/.test(roof),
    floors,
    year: firstUseYear,
    townHeat: /kaugküte/.test(`${of('Soojusvarustuse liik')} ${of('Soojusallikas')}`),
  };
}

/** What the register knows of how a home is laid out; null where it says nothing. */
export interface Home {
  year: number | null;
  floors: number | null;
  rooms: number | null;
  /** square metres inside its walls */
  net: number | null;
  /** a row house or one of two homes */
  attached: boolean;
}

/** What the register gives as a list, as one thing or not at all; its lists may have empty places. */
export const list = <T>(v: T | readonly T[] | null | undefined): readonly T[] => (Array.isArray(v) ? v as readonly T[] : [v as T]).filter((o) => o !== null && o !== undefined);

export function readHome(payload: EhrBuildingPayload | null): Home {
  if (!payload?.ehitis) return { year: null, floors: null, rooms: null, net: null, attached: false };
  const { firstUseYear: year, floors, areaM2: net, attached } = extractFacts(payload);
  // told for the house, for each home in it, or for both
  const inHomes = list(payload.ehitis.ehitiseKehand?.kehand).flatMap((k) => list(k.ehitiseOsad?.ehitiseOsa))
    .reduce((sum, part) => sum + (toPosNum(part.ehitiseOsaPohiandmed?.tubadeArv) ?? 0), 0);
  const rooms = Math.max(inHomes, toPosNum(payload.ehitis.ehitisePohiandmed?.tubadeArv) ?? 0);
  return { year, floors, rooms: rooms || null, net, attached };
}

export function readAreas(payload: EhrBuildingPayload | null): Areas {
  if (!payload?.ehitis) return { base: null, net: null, floors: null, cellars: null, year: null };
  const said = payload.ehitis.ehitisePohiandmed;
  const { floors, areaM2: net, firstUseYear: year } = extractFacts(payload);
  return { base: toPosNum(said?.ehitisalunePind), net, floors, cellars: toPosNum(said?.maaalusteKorrusteArv), year };
}

/** What the register says of a house in its own words and numbers, to be read; null where it says nothing. */
export interface Recorded {
  year: number | null;
  floors: number | null;
  walls: string | null;
  roof: string | null;
  /** square metres that the house stands on */
  base: number | null;
}

export function readRecord(payload: EhrBuildingPayload | null): Recorded {
  const { base, floors } = readAreas(payload);
  const year = /\b(1\d{3}|20\d{2})\b/.exec(String(payload?.ehitis?.ehitiseAndmed?.esmaneKasutus ?? ''));
  const said = (kind: string) => (payload && detailsOf(payload, kind).join(', ')) || null;
  return { year: year && Number(year[1]), floors, walls: said(FINISH) ?? said(WALL), roof: said(ROOF), base };
}

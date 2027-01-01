import { fetchJson, fetchJsonWithTimeout } from './inads.ts';
import type { EhrFacts, EhrResult } from './types.ts';

const EHR_API = 'https://livekluster.ehr.ee/api';
const DETACHED = '11101';
// A row or semi-detached section, a two-dwelling house, a row house (Maa-amet's EHR use-code list):
// a model shows the whole building, not one home in it
const ATTACHED = ['11102', '11212', '11221'];
const LIVE_STATES = new Set(['Olemas', 'Püstitamisel']);
const APPLICATION = 11271;
const PERMIT = 12271;
const OLD_LAW = new Set([11219, 12219]);
const EHR_CODE = /^\d{6,12}$/;

/** One technical detail: its kind (`klNimetus`, as "Katusekatte materjal") and what it is. */
export interface EhrFeature {
  nimetus?: string;
  klNimetus?: string;
}

interface EhrPart { liik?: string; ehitiseOsaPohiandmed?: { tubadeArv?: string | number | null } | null }
interface EhrBody { ehitiseOsad?: { ehitiseOsa?: EhrPart | EhrPart[] } | null }

export interface EhrBuildingPayload {
  ehitis?: {
    ehitiseAndmed?: {
      ehrKood?: string;
      kaosKood?: string;
      seisundTxt?: string;
      esmaneKasutus?: string | number | null;
    };
    ehitisePohiandmed?: {
      korgus?: string | number | null;
      maxKorrusteArv?: string | number | null;
      tubadeArv?: string | number | null;
      suletud_netopind?: string | number | null;
      ehitisalunePind?: string | number | null;
      maaalusteKorrusteArv?: string | number | null;
    };
    ehitiseTehnilisedNaitajad?: { tehnilineNaitaja?: EhrFeature[] | EhrFeature };
    ehitiseKasutusotstarbed?: {
      kasutusotstarve?: { kaosKood?: string }[];
    };
    /** its buildings, each with the homes in it; `K` is a dwelling */
    ehitiseKehand?: { kehand?: EhrBody | EhrBody[] };
    ehitiseKujud?: {
      ruumikuju?: {
        kujuJnr?: string | number | null;
        pindala?: string | number | null;
        geometry?: {
          type?: string;
          coordinates?: unknown;
        };
      }[];
    };
  };
}

export interface EhrDocument {
  documentTypeId?: number;
  documentStateText?: string;
  relatedBuildings?: { ehrCode?: string | number }[];
}

export function toPosNum(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractFootprint(payload: EhrBuildingPayload): [number, number][] | null {
  const rk = payload.ehitis?.ehitiseKujud?.ruumikuju?.[0]?.geometry;
  if (!rk || !Array.isArray(rk.coordinates)) return null;
  let rawRing: unknown;
  if (rk.type === 'Polygon') {
    rawRing = rk.coordinates[0];
  } else if (rk.type === 'MultiPolygon' && Array.isArray(rk.coordinates[0])) {
    rawRing = (rk.coordinates[0] as unknown[])[0];
  } else {
    return null;
  }
  if (!Array.isArray(rawRing)) return null;
  const ring: [number, number][] = [];
  for (const pt of rawRing) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const y = Number(pt[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) ring.push([x, y]);
  }
  return ring.length >= 3 ? ring : null;
}

function kaosCodes(payload: EhrBuildingPayload): Set<string> {
  const codes = new Set<string>();
  const kood = payload.ehitis?.ehitiseAndmed?.kaosKood;
  if (kood) codes.add(String(kood));
  for (const k of payload.ehitis?.ehitiseKasutusotstarbed?.kasutusotstarve ?? []) {
    if (k.kaosKood) codes.add(String(k.kaosKood));
  }
  return codes;
}

export function extractFacts(payload: EhrBuildingPayload, codes = kaosCodes(payload)): EhrFacts {
  const andmed = payload.ehitis?.ehitiseAndmed;
  const pohi = payload.ehitis?.ehitisePohiandmed;
  const rawYear = andmed?.esmaneKasutus;
  const yearMatch = rawYear !== null && rawYear !== undefined ? /\b(1[89]\d{2}|20\d{2})\b/.exec(String(rawYear)) : null;
  return {
    floors: toPosNum(pohi?.maxKorrusteArv),
    areaM2: toPosNum(pohi?.suletud_netopind),
    firstUseYear: yearMatch ? Number(yearMatch[1]) : null,
    heightM: toPosNum(pohi?.korgus),
    footprintRing: extractFootprint(payload),
    attached: ATTACHED.some((c) => codes.has(c)),
  };
}

/** Ports scripts/ehr.py's judgement rule to the verified buildingData + document-list payloads. */
export function judgeEhr(
  ehrCode: string,
  payload: EhrBuildingPayload | null,
  docs: EhrDocument[] | null,
  residentialCount = 1,
): EhrResult {
  if (!payload?.ehitis?.ehitiseAndmed) return { status: 'unknown', facts: null };
  const codes = kaosCodes(payload);
  const facts = extractFacts(payload, codes);
  if (residentialCount > 1) return { status: 'unknown', facts };

  const andmed = payload.ehitis.ehitiseAndmed;
  const state = (andmed.seisundTxt ?? '').trim();
  const isDetached = codes.has(DETACHED);

  if (!LIVE_STATES.has(state) || !isDetached) {
    return { status: 'unknown', facts };
  }
  if (!Array.isArray(docs)) return { status: 'unknown', facts };

  const related = docs.filter(
    (d) =>
      Array.isArray(d.relatedBuildings) &&
      d.relatedBuildings.some((r) => String(r.ehrCode ?? '') === ehrCode),
  );
  const has = (typeId: number, stateText: string) =>
    related.some((d) => d.documentTypeId === typeId && d.documentStateText === stateText);

  if (has(APPLICATION, 'Lubatud/Teavitatud') && has(PERMIT, 'Antud')) {
    return { status: 'found', facts };
  }
  const anyPermit = related.some(
    (d) => d.documentTypeId === APPLICATION || d.documentTypeId === PERMIT || OLD_LAW.has(d.documentTypeId ?? -1),
  );
  if (anyPermit) return { status: 'unknown', facts };
  return { status: 'notFound', facts };
}

/** The register's record of one building, an empty one when it knows of none; null when it does not answer in time. */
export async function fetchBuildingData(
  ehrCode: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<EhrBuildingPayload | null> {
  if (!EHR_CODE.test(ehrCode)) return null;
  // "Building Not Found!" comes as a 400
  const asked: typeof fetch = async (url, init) => {
    const answer = await fetchFn(url, init);
    return answer.status === 400 ? new Response(null, { status: 404 }) : answer;
  };
  const record = await fetchJson<EhrBuildingPayload>(
    `${EHR_API}/building/v2/buildingData?ehr_code=${encodeURIComponent(ehrCode)}`, asked, signal, timeoutMs,
  );
  return record === 404 ? {} : record;
}

/** Browser-direct EHR check, with the record it read (5 s timeout, never throws, any failure degrades to `'unknown'`). */
export async function checkEhr(
  ehrCode: string,
  residentialCount = 1,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<EhrResult & { record: EhrBuildingPayload | null }> {
  if (!EHR_CODE.test(ehrCode)) return { status: 'unknown', facts: null, record: null };
  const [building, docs] = await Promise.all([
    fetchBuildingData(ehrCode, fetchFn, signal),
    fetchJsonWithTimeout<EhrDocument[]>(
      `${EHR_API}/document/v1/document/building/${encodeURIComponent(ehrCode)}`,
      fetchFn,
      signal,
    ),
  ]);
  return { ...judgeEhr(ehrCode, building, docs, residentialCount), record: building };
}

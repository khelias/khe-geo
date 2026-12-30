import type { AddressPick } from './types.ts';

const INADS_URL = 'https://inaadress.maaamet.ee/inaadress/gazetteer';
const TIMEOUT_MS = 5000;
const SHOWN_RESULTS = 6;
// More rows than shown, so an elamu that In-ADS ranks below its outbuildings still joins their group.
const FETCHED_RESULTS = 12;

interface InAdsRawAddress {
  ipikkaadress?: string;
  pikkaadress?: string;
  aadresstekst?: string;
  tunnus?: string;
  ads_oid?: string;
  koodaadress?: string;
  viitepunkt_x?: string | number;
  viitepunkt_y?: string | number;
}

interface InAdsResponse {
  addresses?: InAdsRawAddress[];
}

function toPick(raw: InAdsRawAddress): AddressPick | null {
  const fullAddress = (raw.ipikkaadress ?? raw.pikkaadress ?? '').trim();
  const shortAddress = (raw.aadresstekst ?? '').trim() || fullAddress.split(',')[0]?.trim() || '';
  const x = Number(raw.viitepunkt_x);
  const y = Number(raw.viitepunkt_y);
  if (!fullAddress || !Number.isFinite(x) || !Number.isFinite(y) || x <= 0 || y <= 0) return null;
  return {
    fullAddress,
    shortAddress,
    ehrCode: (raw.tunnus ?? '').trim(),
    adsOid: (raw.ads_oid ?? '').trim(),
    koodaadress: (raw.koodaadress ?? '').trim(),
    x,
    y,
  };
}

export async function fetchJsonWithTimeout<T>(url: string, fetchFn: typeof fetch, signal?: AbortSignal, timeoutMs?: number): Promise<T | null> {
  const answer = await fetchJson<T>(url, fetchFn, signal, timeoutMs);
  return answer === 404 ? null : answer;
}

/** 404 where there is no such thing, null when there was no answer or no good one. */
export async function fetchJson<T>(url: string, fetchFn: typeof fetch, signal?: AbortSignal, timeoutMs = TIMEOUT_MS): Promise<T | 404 | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { ctrl.abort(); }, timeoutMs);
  const onAbort = () => { ctrl.abort(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetchFn(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (res.status === 404) return 404;
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export type BuildingKind = 'residential' | 'outbuilding';

/** ADS `EE...` is a residential building (elamu), `ME...` any non-residential one (Kiili vallamaja is `ME`). */
export function isResidential(adsOid: string): boolean {
  return adsOid.startsWith('EE');
}

export function isNonResidential(adsOid: string): boolean {
  return adsOid.startsWith('ME');
}

function kindRank(adsOid: string): number {
  if (isResidential(adsOid)) return 0;
  if (isNonResidential(adsOid)) return 1;
  return 2;
}

/**
 * Groups buildings sharing a non-empty `koodaadress` at their first-seen position and orders
 * residential buildings (`EE...`) ahead of outbuildings (`ME...`) within each shared address.
 */
export function sortAddressPicks(picks: readonly AddressPick[]): AddressPick[] {
  const groups: AddressPick[][] = [];
  const byCode = new Map<string, AddressPick[]>();
  for (const pick of picks) {
    if (!pick.koodaadress) {
      groups.push([pick]);
      continue;
    }
    let group = byCode.get(pick.koodaadress);
    if (!group) {
      group = [];
      byCode.set(pick.koodaadress, group);
      groups.push(group);
    }
    group.push(pick);
  }
  const out: AddressPick[] = [];
  for (const group of groups) {
    if (group.length > 1) {
      group.sort((a, b) => kindRank(a.adsOid) - kindRank(b.adsOid));
    }
    out.push(...group);
  }
  return out;
}

/** A tag per pick where several picks share a `koodaadress`; a non-residential one is an outbuilding only beside an elamu. */
export function buildingTags(picks: readonly Pick<AddressPick, 'adsOid' | 'koodaadress'>[]): (BuildingKind | null)[] {
  const counts = new Map<string, number>();
  const withHome = new Set<string>();
  for (const pick of picks) {
    if (!pick.koodaadress) continue;
    counts.set(pick.koodaadress, (counts.get(pick.koodaadress) ?? 0) + 1);
    if (isResidential(pick.adsOid)) withHome.add(pick.koodaadress);
  }
  return picks.map((pick) => {
    if (!pick.koodaadress || (counts.get(pick.koodaadress) ?? 0) < 2) return null;
    if (isResidential(pick.adsOid)) return 'residential';
    if (isNonResidential(pick.adsOid) && withHome.has(pick.koodaadress)) return 'outbuilding';
    return null;
  });
}

/** Query Estonian In-ADS for building addresses (`EHITISHOONE`); null when the search itself failed. It answers without a
 * list when it knows no such address. */
export async function searchAddresses(
  query: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<AddressPick[] | null> {
  const q = query.trim();
  if (q.length < 3) return [];
  const params = new URLSearchParams({ address: q, features: 'EHITISHOONE', results: String(FETCHED_RESULTS) });
  const data = await fetchJsonWithTimeout<InAdsResponse>(`${INADS_URL}?${params.toString()}`, fetchFn, signal);
  if (!data) return null;
  const seen = new Set<string>();
  const out: AddressPick[] = [];
  for (const raw of data.addresses ?? []) {
    const pick = toPick(raw);
    if (!pick) continue;
    const key = pick.adsOid || pick.ehrCode || pick.fullAddress;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pick);
  }
  return sortAddressPicks(out).slice(0, SHOWN_RESULTS);
}

/** Residential buildings at the exact same `koodaadress` (avoids prefix collisions like `Kase tee 1` vs `10..19`). */
export async function residentialCountAt(
  pick: AddressPick,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<number> {
  if (!pick.koodaadress) return isResidential(pick.adsOid) ? 1 : 0;
  const params = new URLSearchParams({ address: pick.fullAddress, features: 'EHITISHOONE', results: '30' });
  const data = await fetchJsonWithTimeout<InAdsResponse>(`${INADS_URL}?${params.toString()}`, fetchFn, signal);
  if (!Array.isArray(data?.addresses)) return isResidential(pick.adsOid) ? 1 : 0;
  const residentialOids = new Set<string>();
  if (isResidential(pick.adsOid)) residentialOids.add(pick.adsOid);
  for (const raw of data.addresses) {
    if ((raw.koodaadress ?? '').trim() !== pick.koodaadress) continue;
    const oid = (raw.ads_oid ?? '').trim();
    if (!oid || oid === pick.adsOid) continue;
    if (isResidential(oid)) residentialOids.add(oid);
  }
  return residentialOids.size;
}

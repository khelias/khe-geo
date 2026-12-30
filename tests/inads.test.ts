import { describe, expect, it } from 'vitest';
import {
  buildingTags,
  residentialCountAt,
  searchAddresses,
  sortAddressPicks,
} from '../src/state/inads.ts';
import type { AddressPick } from '../src/state/types.ts';

function mockFetch(payload: unknown, ok = true): typeof fetch {
  return (() => Promise.resolve({
    ok,
    json: () => Promise.resolve(payload),
  })) as unknown as typeof fetch;
}

describe('In-ADS client', () => {
  it('returns empty for queries shorter than 3 chars', async () => {
    const fn = (() => Promise.reject(new Error('should not call'))) as unknown as typeof fetch;
    expect(await searchAddresses('ab', fn)).toEqual([]);
  });

  it('knows no such address when the answer has no list, and has failed only without an answer', async () => {
    expect(await searchAddresses('Kase tee 1', mockFetch({ host: 'x' }))).toEqual([]);
    expect(await searchAddresses('Kase tee 1', () => Promise.reject(new Error('down')))).toBeNull();
  });

  it('parses and deduplicates In-ADS building hits', async () => {
    const res = await searchAddresses('Kase tee 1', mockFetch({
      addresses: [
        {
          ipikkaadress: 'Kase tee 1, Näidisküla, Harju maakond',
          aadresstekst: 'Kase tee 1',
          tunnus: '199900001',
          ads_oid: 'EE99900001',
          koodaadress: '370000001',
          viitepunkt_x: '500250.5',
          viitepunkt_y: '6500250.2',
        },
        {
          ipikkaadress: 'Kase tee 1, Näidisküla, Harju maakond',
          aadresstekst: 'Kase tee 1',
          tunnus: '199900001',
          ads_oid: 'EE99900001',
          koodaadress: '370000001',
          viitepunkt_x: '500250.5',
          viitepunkt_y: '6500250.2',
        },
      ],
    }));
    expect(res).toHaveLength(1);
    expect(res?.[0]).toMatchObject({ shortAddress: 'Kase tee 1', ehrCode: '199900001', adsOid: 'EE99900001', x: 500250.5, y: 6500250.2 });
  });

  it('filters residentialCountAt strictly by koodaadress so prefix hits are ignored', async () => {
    const pick = {
      fullAddress: 'Kase tee 1, Näidisküla',
      shortAddress: 'Kase tee 1',
      ehrCode: '199900001',
      adsOid: 'EE99900001',
      koodaadress: '370000001',
      x: 500250,
      y: 6500250,
    };
    const out = await residentialCountAt(pick, mockFetch({
      addresses: [
        { ads_oid: 'EE99900001', koodaadress: '370000001' },
        { ads_oid: 'ME99900002', koodaadress: '370000001' },
        { ads_oid: 'EE99900010', koodaadress: '370000010' }, // Kase tee 10 prefix match - must ignore!
      ],
    }));
    expect(out).toBe(1);
    const outPick = { ...pick, adsOid: 'ME99900002' };
    expect(await residentialCountAt(outPick, mockFetch({
      addresses: [
        { ads_oid: 'EE99900001', koodaadress: '370000001' },
        { ads_oid: 'ME99900002', koodaadress: '370000001' },
      ],
    }))).toBe(1);
    expect(await residentialCountAt(outPick, mockFetch({ addresses: [{ ads_oid: 'ME99900002', koodaadress: '370000001' }] }))).toBe(0);
  });

  it('counts multiple EE buildings sharing koodaadress', async () => {
    const pick = {
      fullAddress: 'Kase tee 1, Näidisküla',
      shortAddress: 'Kase tee 1',
      ehrCode: '199900001',
      adsOid: 'EE99900001',
      koodaadress: '370000001',
      x: 500250,
      y: 6500250,
    };
    const out = await residentialCountAt(pick, mockFetch({
      addresses: [
        { ads_oid: 'EE99900001', koodaadress: '370000001' },
        { ads_oid: 'EE99900003', koodaadress: '370000001' },
      ],
    }));
    expect(out).toBe(2);
  });

  it('tags shared-address buildings, ME as outbuilding only beside an EE', () => {
    const b = (adsOid: string, koodaadress: string) => ({ adsOid, koodaadress });
    expect(buildingTags([b('EE1', 'A'), b('ME2', 'A'), b('ME3', 'B')])).toEqual(['residential', 'outbuilding', null]);
    expect(buildingTags([b('ME1', 'C'), b('ME2', 'C')])).toEqual([null, null]);
    expect(buildingTags([b('EE1', ''), b('ME2', '')])).toEqual([null, null]);
    expect(buildingTags([b('EE1', 'D'), b('TE2', 'D')])).toEqual(['residential', null]);
  });

  it('sorts residential (EE) buildings ahead of outbuildings (ME) within a shared koodaadress', async () => {
    const res = await searchAddresses('Männi tee', mockFetch({
      addresses: [
        {
          ipikkaadress: 'Männi tee 7, Näidisküla',
          aadresstekst: 'Männi tee 7',
          tunnus: '199900002',
          ads_oid: 'ME99900002',
          koodaadress: '370000007',
          viitepunkt_x: '500264',
          viitepunkt_y: '6500252',
        },
        {
          ipikkaadress: 'Männi tee 9, Näidisküla',
          aadresstekst: 'Männi tee 9',
          tunnus: '199900009',
          ads_oid: 'ME99900009',
          koodaadress: '370000009',
          viitepunkt_x: '500300',
          viitepunkt_y: '6500300',
        },
        {
          ipikkaadress: 'Männi tee 7, Näidisküla',
          aadresstekst: 'Männi tee 7',
          tunnus: '199900001',
          ads_oid: 'EE99900001',
          koodaadress: '370000007',
          viitepunkt_x: '500250',
          viitepunkt_y: '6500250',
        },
      ],
    }));
    expect(res?.map((r) => r.adsOid)).toEqual(['EE99900001', 'ME99900002', 'ME99900009']);
    expect(buildingTags(res ?? [])).toEqual(['residential', 'outbuilding', null]);
  });

  it('does not group or mark empty koodaadress entries as duplicates', () => {
    const mk = (adsOid: string, koodaadress: string): AddressPick => ({
      fullAddress: `A ${adsOid}`,
      shortAddress: `A ${adsOid}`,
      ehrCode: '',
      adsOid,
      koodaadress,
      x: 500000,
      y: 6500000,
    });
    const picks = [mk('ME1', ''), mk('EE2', '')];
    expect(sortAddressPicks(picks).map((p) => p.adsOid)).toEqual(['ME1', 'EE2']);
    expect(buildingTags(picks)).toEqual([null, null]);
  });
});

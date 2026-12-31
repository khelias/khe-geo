import { describe, expect, it } from 'vitest';
import { checkEhr, judgeEhr, type EhrBuildingPayload, type EhrDocument } from '../src/state/ehr.ts';
import { buildLod1Fallback, fromRegister } from '../src/state/lod1.ts';

const detached = (over: Partial<NonNullable<NonNullable<EhrBuildingPayload['ehitis']>['ehitiseAndmed']>> = {}): EhrBuildingPayload => ({
  ehitis: {
    ehitiseAndmed: {
      ehrKood: '199900001',
      kaosKood: '11101',
      seisundTxt: 'Olemas',
      esmaneKasutus: '2021',
      ...over,
    },
    ehitisePohiandmed: { korgus: '6.8', maxKorrusteArv: '2', suletud_netopind: '164.5' },
    ehitiseKujud: {
      ruumikuju: [{
        geometry: {
          type: 'Polygon',
          coordinates: [[[500244, 6500246], [500256, 6500246], [500256, 6500254], [500244, 6500254], [500244, 6500246]]],
        },
      }],
    },
  },
});

const doc = (documentTypeId: number, documentStateText: string, ehrCode = '199900001'): EhrDocument => ({
  documentTypeId,
  documentStateText,
  relatedBuildings: [{ ehrCode }],
});

describe('judgeEhr and checkEhr', () => {
  it('returns found for a detached live house with granted application and permit', () => {
    const res = judgeEhr('199900001', detached(), [doc(11271, 'Lubatud/Teavitatud'), doc(12271, 'Antud')]);
    expect(res.status).toBe('found');
    expect(res.facts?.floors).toBe(2);
    expect(res.facts?.areaM2).toBe(164.5);
    expect(res.facts?.firstUseYear).toBe(2021);
    expect(res.facts?.heightM).toBe(6.8);
    expect(res.facts?.footprintRing?.length).toBe(5);
  });

  it('accepts Püstitamisel state', () => {
    const res = judgeEhr('199900001', detached({ seisundTxt: 'Püstitamisel' }), [doc(11271, 'Lubatud/Teavitatud'), doc(12271, 'Antud')]);
    expect(res.status).toBe('found');
  });

  it('returns unknown for old-law permits (11219/12219)', () => {
    const res = judgeEhr('199900001', detached(), [doc(11219, 'Lubatud/Teavitatud'), doc(12219, 'Antud')]);
    expect(res.status).toBe('unknown');
  });

  it('returns unknown for semi-detached / terraced houses (11102/11103)', () => {
    expect(judgeEhr('199900001', detached({ kaosKood: '11102' }), [doc(11271, 'Lubatud/Teavitatud'), doc(12271, 'Antud')]).status).toBe('unknown');
    expect(judgeEhr('199900001', detached({ kaosKood: '11103' }), [doc(11271, 'Lubatud/Teavitatud'), doc(12271, 'Antud')]).status).toBe('unknown');
    expect(judgeEhr('199900001', detached({ kaosKood: '11212' }), []).facts?.attached).toBe(true);
    expect(judgeEhr('199900001', detached({ kaosKood: '11103' }), []).facts?.attached).toBe(false);
    expect(judgeEhr('199900001', detached(), []).facts?.attached).toBe(false);
  });

  it('returns unknown when multiple residential houses share the address', () => {
    const res = judgeEhr('199900001', detached(), [doc(11271, 'Lubatud/Teavitatud'), doc(12271, 'Antud')], 2);
    expect(res.status).toBe('unknown');
  });

  it('ignores permit documents linked only to a different ehrCode', () => {
    const res = judgeEhr('199900001', detached(), [doc(11271, 'Lubatud/Teavitatud', '999999999'), doc(12271, 'Antud', '999999999')]);
    expect(res.status).toBe('notFound');
  });

  it('returns notFound for a detached house with no permit documents', () => {
    expect(judgeEhr('199900001', detached(), []).status).toBe('notFound');
  });

  it('returns unknown for pending permits (Menetluses) and Realiseerimata state, and notFound for non-permit notices (11511)', () => {
    expect(judgeEhr('199900001', detached(), [doc(11271, 'Menetluses'), doc(12271, 'Menetluses')]).status).toBe('unknown');
    expect(judgeEhr('199900001', detached({ seisundTxt: 'Realiseerimata' }), [doc(11271, 'Lubatud/Teavitatud'), doc(12271, 'Antud')]).status).toBe('unknown');
    expect(judgeEhr('199900001', detached(), [doc(11511, 'Registrisse kantud')]).status).toBe('notFound');
  });

  it('degrades to unknown on invalid ehrCode or network error', async () => {
    expect((await checkEhr('')).status).toBe('unknown');
    const failFetch = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch;
    expect((await checkEhr('199900001', 1, failFetch)).status).toBe('unknown');
  });

  it('builds a valid LoD1 fallback mesh from EHR footprint and height', () => {
    const res = judgeEhr('199900001', detached(), []);
    const model = res.facts ? buildLod1Fallback('Näidise tee 1', res.facts) : null;
    expect(model).not.toBeNull();
    expect(model?.source).toBe('ehr-lod1');
    expect(model?.size[0]).toBeCloseTo(12, 0);
    expect(model?.size[2]).toBeCloseTo(8, 0);
    expect(model?.walls.length).toBeGreaterThan(0);
    expect(model?.wallAo.length).toBe((model?.walls.length ?? 0) / 3);
    expect(model?.roofs.length).toBeGreaterThan(0);
  });
});

it('hands on the record it read, and none when the register is silent', async () => {
  const fetchFn = ((url: string) => Promise.resolve(new Response(JSON.stringify(url.includes('/buildingData') ? detached() : [])))) as unknown as typeof fetch;
  expect((await checkEhr('199900001', 1, fetchFn)).record).toEqual(detached());
  expect((await checkEhr('199900001', 1, () => Promise.reject(new Error('offline')))).record).toBeNull();
});

describe('a house that is only in the register', () => {
  const pick = { fullAddress: '', shortAddress: 'Männi tee 7-3', ehrCode: '199900001-3', adsOid: 'EE1', koodaadress: '', x: 500256, y: 6500246 };

  it('is a building like the tiles\', in its own middle and with the whole building\'s number', () => {
    const b = fromRegister(pick, detached());
    expect(b).toMatchObject({ ehr: '199900001', etak: '199900001', ads: 'EE1', tyyp: 10, x: 500250, y: 6500250, h: 6.8 });
    expect([...(b?.size ?? [])].sort((p, q) => p - q)).toEqual([6.8, 8, 12]);
  });

  it('is none without an outline', () => {
    expect(fromRegister(pick, null)).toBeNull();
    expect(fromRegister(pick, { ehitis: {} })).toBeNull();
  });
});

export interface AddressPick {
  fullAddress: string;
  shortAddress: string;
  ehrCode: string;
  adsOid: string;
  koodaadress: string;
  /** EPSG:3301 Easting (m) */
  x: number;
  /** EPSG:3301 Northing (m) */
  y: number;
}

export interface TileBuilding {
  etak: string;
  ehr: string;
  ads: string;
  tyyp: number;
  als: string;
  x: number;
  y: number;
  h: number;
  northDeg: number;
  roofFaces: number;
  size: [number, number, number];
  walls: number[];
  wallAo: number[];
  sokkel: number[];
  roofs: number[];
  fascia: number[];
  footprint: [number, number, number, number][];
}

export interface TilePayload<Building = TileBuilding> {
  v: number;
  tx: number;
  ty: number;
  buildings: Building[];
}

export interface PreviewModel {
  source: 'maa-amet-lod2' | 'ehr-lod1';
  shortAddress: string;
  northDeg: number;
  height: number;
  roofFaces: number;
  size: [number, number, number];
  walls: number[];
  wallAo: number[];
  sokkel: number[];
  roofs: number[];
  fascia: number[];
  footprint: [number, number, number, number][];
}

export type EhrStatus = 'found' | 'notFound' | 'unknown';

export interface EhrFacts {
  floors: number | null;
  areaM2: number | null;
  firstUseYear: number | null;
  heightM: number | null;
  footprintRing: [number, number][] | null;
  attached: boolean;
}

export interface EhrResult {
  status: EhrStatus;
  facts: EhrFacts | null;
}

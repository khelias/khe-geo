// The state's building shapes as tiles from an R2 bucket, for any Worker that binds one: v1 of 500 m, v2 of 250 m and packed.
// `found` is what scripts/found.py read on the houses of a v1 square.

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** What is used of an R2 object. */
export interface Geo3dObject {
  body?: ReadableStream | null;
}

/** What is used of an R2 binding, without a Worker's types, so that it compiles anywhere. */
export interface Geo3dBucket {
  get(key: string): Promise<Geo3dObject | null>;
}

const TILE_PATH = /^\/api\/eelvaade\/(v[12]|found)\/(\d{3,4})_(\d{4,5})$/;
// Estonia EPSG:3301 extent in 500 m cells: Easting 300..800 km (600..1600), Northing 6300..6700 km (12600..13400); v2 has two on each side of one
const TX_MIN = 600;
const TX_MAX = 1600;
const TY_MIN = 12600;
const TY_MAX = 13400;

const BASE_HEADERS = {
  'X-Robots-Tag': 'noindex',
};

/** GET /api/eelvaade/<v1|v2|found>/<tx>_<ty>: streams one pre-built gzipped JSON tile of public LoD2 buildings. */
export async function tile(request: Request, url: URL, bucket: Geo3dBucket | undefined): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { ...BASE_HEADERS, Allow: 'GET, HEAD' } });
  }
  const match = TILE_PATH.exec(url.pathname);
  if (!match) return json({ error: 'bad tile key' }, 400);
  const [, form = '', x = '', y = ''] = match;
  const [tx, ty] = [Number(x), Number(y)];
  const cells = form === 'v2' ? 2 : 1;
  if (tx < TX_MIN * cells || tx > TX_MAX * cells || ty < TY_MIN * cells || ty > TY_MAX * cells) {
    return json({ error: 'tile out of bounds' }, 400);
  }
  if (!bucket) return json({ error: 'preview is not configured' }, 503);
  const obj = await bucket.get(`${form === 'found' ? 'found/v1' : form}/${String(tx)}_${String(ty)}.json.gz`);
  if (!obj?.body) {
    return new Response(request.method === 'HEAD' ? null : JSON.stringify({ status: 'not_found' }), {
      status: 404,
      headers: {
        ...BASE_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }
  const init: ResponseInit & { encodeBody?: 'automatic' | 'manual' } = {
    status: 200,
    encodeBody: 'manual',
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Cache-Control': 'public, max-age=86400',
    },
  };
  if (request.method === 'HEAD') {
    await obj.body.cancel();
    return new Response(null, init);
  }
  return new Response(obj.body, init);
}

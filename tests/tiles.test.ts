import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { tile, type Geo3dBucket } from '../src/tiles.ts';

function fakeBucket(files: Record<string, Uint8Array>): Geo3dBucket {
  return {
    get(key: string) {
      const data = files[key];
      if (!data) return Promise.resolve(null);
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(data);
          controller.close();
        },
      });
      return Promise.resolve({ body });
    },
  };
}

describe('GET /api/eelvaade/<form>/<tx>_<ty>', () => {
  const sample = gzipSync(Buffer.from(JSON.stringify({ v: 1, tx: 1000, ty: 13000, buildings: [] })));
  const bucket = fakeBucket({ 'v1/1000_13000.json.gz': sample, 'v2/2001_26001.json.gz': sample, 'found/v1/1000_13000.json.gz': sample });
  const ask = (path: string, from: Geo3dBucket | undefined = bucket, init?: RequestInit) => {
    const request = new Request(`https://example.org${path}`, init);
    return tile(request, new URL(request.url), from);
  };

  it('streams a valid gzipped tile with cache and noindex headers', async () => {
    const res = await ask('/api/eelvaade/v1/1000_13000');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('Content-Encoding')).toBe('gzip');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(buf).toEqual(new Uint8Array(sample));
  });

  it('answers a small square from its own set', async () => {
    expect((await ask('/api/eelvaade/v2/2001_26001')).status).toBe(200);
    expect((await ask('/api/eelvaade/v2/2000_26001')).status).toBe(404);
  });

  it('answers what was measured on the houses of a large square', async () => {
    expect((await ask('/api/eelvaade/found/1000_13000')).status).toBe(200);
    expect((await ask('/api/eelvaade/found/1001_13000')).status).toBe(404);
    expect((await ask('/api/eelvaade/found/2001_26001')).status).toBe(400);
  });

  it('supports HEAD without body and cancels the R2 stream', async () => {
    let cancelled = false;
    const trackingBucket: Geo3dBucket = {
      get: () =>
        Promise.resolve({
          body: new ReadableStream({
            pull() {
              // Keep open until cancelled
            },
            cancel() {
              cancelled = true;
            },
          }),
        }),
    };
    const res = await ask('/api/eelvaade/v1/1000_13000', trackingBucket, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Encoding')).toBe('gzip');
    expect(await res.text()).toBe('');
    expect(cancelled).toBe(true);
  });

  it('rejects non-GET/HEAD methods with 405', async () => {
    const res = await ask('/api/eelvaade/v1/1000_13000', bucket, { method: 'POST' });
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('GET, HEAD');
  });

  it('rejects malformed keys and path traversal with 400', async () => {
    for (const bad of ['/api/eelvaade/v1/.._13000', '/api/eelvaade/v1/1000_13000.json.gz', '/api/eelvaade/v1/abc_def', '/api/eelvaade/v3/1000_13000']) {
      const res = await ask(bad);
      expect(res.status, bad).toBe(400);
    }
  });

  it('rejects out-of-Estonia tile bounds with 400', async () => {
    for (const bad of ['/api/eelvaade/v1/599_13000', '/api/eelvaade/v1/1601_13000', '/api/eelvaade/v1/1000_12599', '/api/eelvaade/v1/1000_13401', '/api/eelvaade/v2/1199_26000', '/api/eelvaade/v2/3201_26000', '/api/eelvaade/v2/2000_26801']) {
      const res = await ask(bad);
      expect(res.status, bad).toBe(400);
    }
  });

  it('answers 404 with cache header on a missing tile', async () => {
    const res = await ask('/api/eelvaade/v1/1001_13000');
    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=3600');
    expect(await res.json()).toEqual({ status: 'not_found' });
  });

  it('answers 503 without a bucket', async () => {
    const res = await tile(new Request('https://example.org/api/eelvaade/v1/1000_13000'), new URL('https://example.org/api/eelvaade/v1/1000_13000'), undefined);
    expect(res.status).toBe(503);
  });
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  assertNoShrink,
  assertSameAsLive,
  buildR2EuEndpoint,
  checkS3,
  collectFound,
  collectTiles,
  getObjectS3,
  objectUrl,
  parseArgs,
  putObjectS3,
  resolveS3Config,
  signS3Request,
  uploadSquares,
  uploadTilesS3,
} from '../scripts/geo3d-upload.mjs';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function ok(body = '') {
  return {
    ok: true,
    status: 200,
    body: { cancel: async () => {} },
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  };
}

function fail(status) {
  return { ok: false, status, headers: new Headers(), body: { cancel: async () => {} }, text: async () => 'nope' };
}

function makeTileDir(buildingCount) {
  const dir = mkdtempSync(join(tmpdir(), 'geo3d-upload-test-'));
  const v1 = join(dir, 'v1');
  mkdirSync(v1);
  writeFileSync(join(v1, '1000_13000.json.gz'), gzipSync(JSON.stringify({ v: 1, buildings: [] })));
  writeFileSync(join(v1, '1001_13000.json.gz'), gzipSync(JSON.stringify({ v: 1, buildings: [] })));
  writeFileSync(join(v1, 'manifest.json'), JSON.stringify({ tileCount: 2, buildingCount }));
  const v2 = join(dir, 'v2');
  mkdirSync(v2);
  writeFileSync(join(v2, '2001_26001.json.gz'), gzipSync(JSON.stringify({ v: 2, buildings: [] })));
  writeFileSync(join(v2, 'manifest.json'), JSON.stringify({ tileCount: 1, buildingCount }));
  return dir;
}

describe('geo3d-upload CLI and config', () => {
  it('parses flags and validates concurrency', () => {
    assert.deepEqual(parseArgs(['/tmp/tiles']), {
      out: '/tmp/tiles',
      dryRun: false,
      check: false,
      allowShrink: false,
      onlyV2: false,
      found: false,
      concurrency: 32,
      help: false,
    });
    assert.deepEqual(parseArgs(['/tmp/tiles', '--allow-shrink', '--dry-run', '--concurrency', '16']), {
      out: '/tmp/tiles',
      dryRun: true,
      check: false,
      allowShrink: true,
      onlyV2: false,
      found: false,
      concurrency: 16,
      help: false,
    });
    assert.equal(parseArgs(['--check']).check, true);
    assert.throws(() => parseArgs(['--check', '/tmp/tiles']), /--check takes no OUT/);
    assert.throws(() => parseArgs(['--check', '--dry-run']), /--check takes no OUT or --dry-run/);
    assert.equal(parseArgs(['/tmp/tiles', '--concurrency=64']).concurrency, 64);
    assert.throws(() => parseArgs(['/tmp/tiles', '--concurrency', '0']), /between 1 and/);
    assert.throws(() => parseArgs(['/tmp/tiles', '--concurrency', 'abc']), /invalid --concurrency/);
    assert.throws(() => parseArgs(['/tmp/tiles', '--nope']), /unknown option/);
  });

  it('builds EU R2 S3 endpoint and rejects unsafe account ids', () => {
    assert.equal(
      buildR2EuEndpoint('abc123def456'),
      'https://abc123def456.eu.r2.cloudflarestorage.com',
    );
    assert.throws(() => buildR2EuEndpoint(''), /invalid R2 account id/);
    assert.throws(() => buildR2EuEndpoint('acct.evil.com/x'), /invalid R2 account id/);
    assert.throws(() => buildR2EuEndpoint('acct@evil'), /invalid R2 account id/);
  });

  it('resolves S3 credentials from R2_ACCOUNT_ID or CLOUDFLARE_ACCOUNT_ID', () => {
    const cfg = resolveS3Config({
      R2_ACCOUNT_ID: '',
      CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef',
      R2_ACCESS_KEY_ID: 'ak-test',
      R2_SECRET_ACCESS_KEY: 'sk-test',
    });
    assert.deepEqual(cfg, {
      endpoint: 'https://0123456789abcdef.eu.r2.cloudflarestorage.com',
      accessKeyId: 'ak-test',
      secretAccessKey: 'sk-test',
    });
    assert.throws(
      () => resolveS3Config({ R2_ACCESS_KEY_ID: 'ak-only' }),
      /R2_ACCOUNT_ID.*R2_SECRET_ACCESS_KEY/,
    );
  });

  it('collects sorted tiles', () => {
    const dir = makeTileDir();
    try {
      const { tiles, manifest } = collectTiles(dir);
      assert.deepEqual(tiles.map((t) => t.key), ['v1/1000_13000.json.gz', 'v1/1001_13000.json.gz']);
      assert.equal(manifest, join(dir, 'v1', 'manifest.json'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('geo3d-upload SigV4 signing', () => {
  it('produces a valid AWS4-HMAC-SHA256 signature for R2 EU PUTs', () => {
    const url = objectUrl('https://0123456789abcdef.eu.r2.cloudflarestorage.com', 'taskukodu-geo3d', 'v1/1000_13000.json.gz');
    const body = Buffer.from('gzip-bytes');
    const now = new Date('2026-11-30T11:05:09.123Z');
    const signed = signS3Request({
      method: 'PUT',
      url,
      body,
      accessKeyId: 'AKIA_TEST_KEY',
      secretAccessKey: 'SECRET_TEST_VALUE',
      contentType: 'application/json',
      contentEncoding: 'gzip',
      now,
    });

    const expectedHash = createHash('sha256').update(body).digest('hex');
    assert.equal(signed.amzDate, '20261130T110509Z');
    assert.equal(signed.payloadHash, expectedHash);
    assert.equal(signed.signedHeaders, 'content-encoding;content-type;host;x-amz-content-sha256;x-amz-date');
    assert.equal('host' in signed.headers, false);
    assert.equal(signed.headers['content-encoding'], 'gzip');
    assert.equal(signed.headers['content-type'], 'application/json');

    const expectedCanonical = [
      'PUT',
      '/taskukodu-geo3d/v1/1000_13000.json.gz',
      '',
      `content-encoding:gzip\ncontent-type:application/json\nhost:0123456789abcdef.eu.r2.cloudflarestorage.com\nx-amz-content-sha256:${expectedHash}\nx-amz-date:20261130T110509Z\n`,
      'content-encoding;content-type;host;x-amz-content-sha256;x-amz-date',
      expectedHash,
    ].join('\n');
    assert.equal(signed.canonicalRequest, expectedCanonical);

    const scope = '20261130/auto/s3/aws4_request';
    const expectedSts = [
      'AWS4-HMAC-SHA256',
      '20261130T110509Z',
      scope,
      createHash('sha256').update(expectedCanonical).digest('hex'),
    ].join('\n');
    const kDate = createHmac('sha256', 'AWS4SECRET_TEST_VALUE').update('20261130').digest();
    const kRegion = createHmac('sha256', kDate).update('auto').digest();
    const kService = createHmac('sha256', kRegion).update('s3').digest();
    const kSigning = createHmac('sha256', kService).update('aws4_request').digest();
    const expectedSig = createHmac('sha256', kSigning).update(expectedSts).digest('hex');
    assert.equal(
      signed.headers.authorization,
      `AWS4-HMAC-SHA256 Credential=AKIA_TEST_KEY/${scope}, SignedHeaders=${signed.signedHeaders}, Signature=${expectedSig}`,
    );
  });

  it('omits content-encoding when not provided (manifest.json)', () => {
    const url = objectUrl('https://0123456789abcdef.eu.r2.cloudflarestorage.com', 'taskukodu-geo3d', 'v1/manifest.json');
    const signed = signS3Request({
      method: 'PUT',
      url,
      body: Buffer.from('{}'),
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      contentType: 'application/json',
      now: new Date('2026-11-30T11:05:09Z'),
    });
    assert.equal(signed.signedHeaders, 'content-type;host;x-amz-content-sha256;x-amz-date');
    assert.equal('content-encoding' in signed.headers, false);
  });

  it('signs a GET with an empty payload and no content headers', () => {
    const url = objectUrl('https://0123456789abcdef.eu.r2.cloudflarestorage.com', 'taskukodu-geo3d', 'v1/manifest.json');
    const signed = signS3Request({
      method: 'GET',
      url,
      accessKeyId: 'AKIA_TEST_KEY',
      secretAccessKey: 'SECRET_TEST_VALUE',
      now: new Date('2026-11-30T11:05:09Z'),
    });
    assert.equal(signed.payloadHash, EMPTY_SHA256);
    assert.equal(signed.signedHeaders, 'host;x-amz-content-sha256;x-amz-date');
    assert.equal('content-type' in signed.headers, false);
    const expectedCanonical = [
      'GET',
      '/taskukodu-geo3d/v1/manifest.json',
      '',
      `host:0123456789abcdef.eu.r2.cloudflarestorage.com\nx-amz-content-sha256:${EMPTY_SHA256}\nx-amz-date:20261130T110509Z\n`,
      'host;x-amz-content-sha256;x-amz-date',
      EMPTY_SHA256,
    ].join('\n');
    assert.equal(signed.canonicalRequest, expectedCanonical);
    const kDate = createHmac('sha256', 'AWS4SECRET_TEST_VALUE').update('20261130').digest();
    const kSigning = ['auto', 's3', 'aws4_request'].reduce((k, part) => createHmac('sha256', k).update(part).digest(), kDate);
    const sts = [
      'AWS4-HMAC-SHA256',
      '20261130T110509Z',
      '20261130/auto/s3/aws4_request',
      createHash('sha256').update(expectedCanonical).digest('hex'),
    ].join('\n');
    const expectedSig = createHmac('sha256', kSigning).update(sts).digest('hex');
    assert.equal(expectedSig, '83c92e3874898b0101c3a4c0a57218b161c09f9a06944b50b2ce5b4fafc8129a');
    assert.match(signed.authorization, new RegExp(`Signature=${expectedSig}$`));
  });
});

describe('geo3d-upload --check and the shrink guard', () => {
  const config = {
    endpoint: 'https://0123456789abcdef.eu.r2.cloudflarestorage.com',
    accessKeyId: 'ak-test',
    secretAccessKey: 'sk-super-secret',
  };
  const live = JSON.stringify({ buildingCount: 1000, generatedAt: '2026-11-30T10:00:00Z' });
  const quiet = () => {};

  it('reads the live manifest and puts the same bytes back', async () => {
    const calls = [];
    const got = await checkS3({
      config,
      log: quiet,
      fetchFn: async (href, init) => {
        calls.push({ href, method: init.method, body: init.body, headers: init.headers });
        return init.method === 'GET' ? ok(live) : ok();
      },
    });
    assert.equal(got.buildingCount, 1000);
    assert.deepEqual(calls.map((c) => c.method), ['GET', 'PUT']);
    assert.ok(calls.every((c) => c.href.endsWith('/taskukodu-geo3d/v1/manifest.json')));
    assert.equal(Buffer.from(calls[1].body).toString('utf8'), live);
    assert.equal(calls[1].headers['content-type'], 'application/json');
  });

  it('names a refused key on a 403 GET or PUT, and writes nothing on 404', async () => {
    await assert.rejects(() => checkS3({ config, log: quiet, fetchFn: async () => fail(403) }), /R2 key refused \(403\) on GET/);
    await assert.rejects(
      () => checkS3({ config, log: quiet, fetchFn: async (_h, init) => (init.method === 'GET' ? ok(live) : fail(403)) }),
      /R2 key refused \(403\) on PUT/,
    );
    const methods = [];
    const got = await checkS3({
      config,
      log: quiet,
      fetchFn: async (_h, init) => {
        methods.push(init.method);
        return fail(404);
      },
    });
    assert.equal(got, null);
    assert.deepEqual(methods, ['GET']);
  });

  it('reports a network failure after its retries', async () => {
    await assert.rejects(
      () => checkS3({
        config,
        log: quiet,
        sleepFn: async () => {},
        fetchFn: async () => {
          throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
        },
      }),
      /cannot reach R2 \(ENOTFOUND\)/,
    );
  });

  it('reads again when the connection is lost in the middle of an answer', async () => {
    let asked = 0;
    const bytes = await getObjectS3({
      ...config,
      key: 'v1/1000_13000.json.gz',
      sleepFn: async () => {},
      fetchFn: async () => {
        asked += 1;
        return asked === 1 ? { ...ok(), arrayBuffer: async () => { throw new Error('terminated'); } } : ok('whole');
      },
    });
    assert.equal(bytes.toString(), 'whole');
  });

  it('refuses a set under 95 % of the live buildings unless allowed', async () => {
    const liveSet = { buildingCount: 1000 };
    assert.doesNotThrow(() => assertNoShrink({ localCount: 950, live: liveSet, allowShrink: false }));
    assert.throws(() => assertNoShrink({ localCount: 949, live: liveSet, allowShrink: false }), /949 buildings .* 1000/);
    assert.throws(() => assertNoShrink({ localCount: 949, live: {}, allowShrink: false }), /no buildingCount/);
    assert.doesNotThrow(() => assertNoShrink({ localCount: 949, live: null, allowShrink: false }));

    const upload = async (buildingCount, allowShrink, liveBody) => {
      const dir = makeTileDir(buildingCount);
      const puts = [];
      try {
        const { tiles, manifest } = collectTiles(dir);
        await uploadTilesS3({
          tiles,
          manifest,
          config,
          allowShrink,
          fetchFn: async (href, init) => {
            if (init.method === 'GET') return liveBody === null ? fail(404) : ok(liveBody);
            puts.push(href);
            return ok();
          },
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      return puts.length;
    };
    assert.equal(await upload(1000, false, live), 3);
    await assert.rejects(() => upload(900, false, live), /refusing to upload 900 buildings/);
    assert.equal(await upload(900, true, live), 3);
    assert.equal(await upload(900, false, null), 3);
  });
});

describe('geo3d-upload S3 upload flow', () => {
  const config = {
    endpoint: 'https://0123456789abcdef.eu.r2.cloudflarestorage.com',
    accessKeyId: 'ak-test',
    secretAccessKey: 'sk-super-secret',
  };

  it('retries 429/503 and network errors, and fails fast on 403 without leaking secrets', async () => {
    let calls = 0;
    const sleeps = [];
    await putObjectS3({
      ...config,
      key: 'v1/1000_13000.json.gz',
      body: Buffer.from('abc'),
      contentType: 'application/json',
      contentEncoding: 'gzip',
      sleepFn: async (ms) => { sleeps.push(ms); },
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) throw new Error('ECONNRESET');
        if (calls === 2) {
          return { ok: false, status: 429, headers: new Headers({ 'retry-after': '2' }), text: async () => 'slow down' };
        }
        return ok();
      },
    });
    assert.equal(calls, 3);
    assert.equal(sleeps.length, 2);
    assert.equal(sleeps[1], 2000);

    let authCalls = 0;
    await assert.rejects(
      () => putObjectS3({
        ...config,
        key: 'v1/1000_13000.json.gz',
        body: Buffer.from('abc'),
        contentType: 'application/json',
        sleepFn: async () => {},
        fetchFn: async () => {
          authCalls += 1;
          return { ok: false, status: 403, headers: new Headers(), text: async () => 'SignatureDoesNotMatch' };
        },
      }),
      (err) => {
        assert.match(err.message, /403/);
        assert.equal(err.message.includes('sk-super-secret'), false);
        return true;
      },
    );
    assert.equal(authCalls, 1);
  });

  it('uploads tiles first with gzip and v1/manifest.json last without content-encoding', async () => {
    const dir = makeTileDir();
    try {
      const { tiles, manifest } = collectTiles(dir);
      const calls = [];
      const progress = [];
      await uploadTilesS3({
        tiles,
        manifest,
        config,
        concurrency: 2,
        onProgress: (p) => progress.push(p),
        fetchFn: async (href, init) => {
          if (init.method === 'GET') return fail(404);
          calls.push({ href, method: init.method, headers: init.headers });
          return ok();
        },
      });
      assert.equal(calls.length, 3);
      const last = calls.at(-1);
      assert.equal(last.href, 'https://0123456789abcdef.eu.r2.cloudflarestorage.com/taskukodu-geo3d/v1/manifest.json');
      assert.equal(last.headers['content-type'], 'application/json');
      assert.equal('content-encoding' in last.headers, false);
      for (const tileCall of calls.slice(0, 2)) {
        assert.equal(tileCall.method, 'PUT');
        assert.equal(tileCall.headers['content-encoding'], 'gzip');
        assert.equal(tileCall.headers['content-type'], 'application/json');
        assert.match(tileCall.headers.authorization, /^AWS4-HMAC-SHA256 Credential=ak-test\/\d{8}\/auto\/s3\/aws4_request/);
      }
      assert.equal(progress.at(-1)?.completed, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not upload v1/manifest.json when a tile upload fails', async () => {
    const dir = makeTileDir();
    try {
      const { tiles, manifest } = collectTiles(dir);
      const uploadedUrls = [];
      await assert.rejects(
        () => uploadTilesS3({
          tiles,
          manifest,
          config,
          concurrency: 1,
          sleepFn: async () => {},
          fetchFn: async (href, init) => {
            if (init.method === 'GET') return fail(404);
            uploadedUrls.push(href);
            if (href.endsWith('1001_13000.json.gz')) {
              return fail(403);
            }
            return ok();
          },
        }),
        /403/,
      );
      assert.equal(uploadedUrls.some((u) => u.endsWith('manifest.json')), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uploads v2/ alone only beside the live v1/ of the same buildings', async () => {
    const dir = makeTileDir(1000);
    const packed = collectTiles(dir, 'v2');
    const live = { 'v1/manifest.json': JSON.stringify({ tileCount: 2, buildingCount: 1000, generatedAt: 'earlier' }) };
    for (const { key } of collectTiles(dir).tiles) live[key] = JSON.stringify({ v: 1, buildings: [] });
    const held = (over = {}) => assertSameAsLive({
      ...collectTiles(dir),
      packed: packed.manifest,
      config,
      fetchFn: async (href) => {
        const body = { ...live, ...over }[href.split('/taskukodu-geo3d/')[1]];
        return body === undefined ? fail(404) : ok(body);
      },
    });
    try {
      await held();
      await assert.rejects(() => held({ 'v1/manifest.json': undefined }), /no live v1/);
      await assert.rejects(() => held({ 'v1/manifest.json': JSON.stringify({ tileCount: 2, buildingCount: 1001 }) }), /buildingCount of its v1\/ is 1000, of the live one 1001/);
      await assert.rejects(() => held({ 'v1/manifest.json': JSON.stringify({ tileCount: 2, buildingCount: 1000, totalBytes: 7 }) }), /totalBytes of its v1\/ is undefined, of the live one 7/);
      await assert.rejects(() => held({ 'v1/1001_13000.json.gz': JSON.stringify({ v: 1, buildings: [1] }) }), /v1\/1001_13000.json.gz is not what is live/);
      const urls = [];
      await uploadTilesS3({ ...packed, form: 'v2', config, fetchFn: async (href, init) => (init.method === 'GET' ? fail(404) : (urls.push(href.split('/taskukodu-geo3d/')[1]), ok())) });
      assert.deepEqual(urls, ['v2/2001_26001.json.gz', 'v2/manifest.json']);
      writeFileSync(packed.manifest, JSON.stringify({ tileCount: 1, buildingCount: 999 }));
      await assert.rejects(() => held(), /999 buildings, v1\/ 1000/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uploads what was found on the homes, and touches nothing else', async () => {
    const dir = makeTileDir(1000);
    try {
      assert.throws(() => collectFound(dir), /missing/);
      mkdirSync(join(dir, 'found/v1'), { recursive: true });
      assert.throws(() => collectFound(dir), /nothing in/);
      for (const name of ['1000_13000.json.gz', '1001_13000.json.gz', 'else.txt']) writeFileSync(join(dir, 'found/v1', name), gzipSync('{"homes":{}}'));
      const calls = [];
      await uploadSquares({ tiles: collectFound(dir), config, concurrency: 1, fetchFn: async (href, init) => (calls.push([init.method, href.split('/taskukodu-geo3d/')[1], init.headers['content-encoding']]), ok()) });
      assert.deepEqual(calls, [['PUT', 'found/v1/1000_13000.json.gz', 'gzip'], ['PUT', 'found/v1/1001_13000.json.gz', 'gzip']]);
      await assert.rejects(() => uploadSquares({ tiles: collectFound(dir), config, fetchFn: async () => fail(403) }), /R2 key refused/);
      assert.equal(parseArgs([dir, '--found']).found, true);
      for (const more of ['--check', '--only-v2', '--allow-shrink']) assert.throws(() => parseArgs([...(more === '--check' ? [] : [dir]), '--found', more]), /--found takes only/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prints what --dry-run would upload, from the CLI', () => {
    const dir = makeTileDir();
    try {
      const out = execFileSync(process.execPath, ['scripts/geo3d-upload.mjs', dir, '--dry-run', '--concurrency', '16'], {
        encoding: 'utf8',
        env: { ...process.env, R2_ACCOUNT_ID: 'acct123' },
      });
      assert.match(out, /tiles via S3, 1 of v2, 2 of v1 \(concurrency 16\) -> https:\/\/acct123\.eu\.r2\.cloudflarestorage\.com\/taskukodu-geo3d \(dry run\)/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

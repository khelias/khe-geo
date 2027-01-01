#!/usr/bin/env node
// Uploads pre-processed Geo3D LoD2 tiles (scripts/geo3d_tiles.py OUT) to the read-only R2 bucket taskukodu-geo3d (EU):
// v2/ and then v1/, each with its manifest last so a partial upload never advertises completion. A house is chosen from v1/ and
// its link read from v2/, so what is new is in v2/ first.
//
// Direct AWS SigV4 PUTs to the Cloudflare R2 EU S3 endpoint (https://<account-id>.eu.r2.cloudflarestorage.com),
// which has no cap like the 1,100 requests in 5 minutes of Cloudflare's REST API. Reads R2_ACCOUNT_ID (or
// CLOUDFLARE_ACCOUNT_ID), R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY from the environment. Refuses a set with
// under 95 % of the live manifest's buildings unless --allow-shrink is given.
//
//   --only-v2  Uploads v2/ alone, beside the live v1/, and only when it is made of the very buildings that v1/ has: links that
//              people have sent open the same house from either.
//   --found  Uploads OUT/found/v1/ alone, what scripts/found.py read on the homes. A square that is not in OUT stays as it is; a
//            house that lies otherwise by now is told from its tile by the page, so nothing is held against the live tiles.
//   --check  Reads the live v1/manifest.json and puts the same bytes back, so a key that cannot
//            write fails before an hour of building rather than after it.
//
// Usage: node scripts/geo3d-upload.mjs OUT [--only-v2] [--dry-run] [--allow-shrink] [--concurrency N]
//        node scripts/geo3d-upload.mjs OUT --found [--dry-run] [--concurrency N]
//        node scripts/geo3d-upload.mjs --check
import { createHash, createHmac } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const BUCKET = 'taskukodu-geo3d';
const DEFAULT_CONCURRENCY = 32;
const MAX_CONCURRENCY = 128;
const REGION = 'auto';
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 250;
const MAX_RETRY_AFTER_MS = 30_000;
const manifestKey = (form) => `${form}/manifest.json`;
const MIN_SHRINK_RATIO = 0.95;
/** How many live tiles are read before v2/ goes up alone. */
const SAMPLES = 200;
const USAGE =
  'usage: node scripts/geo3d-upload.mjs OUT [--only-v2] [--dry-run] [--allow-shrink] [--concurrency N]\n' +
  '       node scripts/geo3d-upload.mjs OUT --found [--dry-run] [--concurrency N]\n' +
  '       node scripts/geo3d-upload.mjs --check';

function squaresIn(outDir, form) {
  const dir = join(outDir, form);
  if (!existsSync(dir)) throw new Error(`missing ${dir}`);
  return readdirSync(dir)
    .filter((name) => /^\d+_\d+\.json\.gz$/.test(name))
    .sort()
    .map((name) => ({ key: `${form}/${name}`, file: join(dir, name) }));
}

export function collectFound(outDir) {
  const tiles = squaresIn(outDir, 'found/v1');
  if (tiles.length === 0) throw new Error(`nothing in ${join(outDir, 'found/v1')}`);
  return tiles;
}

export function collectTiles(outDir, form = 'v1') {
  const tiles = squaresIn(outDir, form);
  const manifest = join(outDir, manifestKey(form));
  if (!existsSync(manifest)) throw new Error(`missing ${manifest}`);
  return { tiles, manifest };
}

export function parseArgs(argv) {
  let out = null;
  let dryRun = false;
  let check = false;
  let allowShrink = false;
  let onlyV2 = false;
  let found = false;
  let concurrency = DEFAULT_CONCURRENCY;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--check') {
      check = true;
    } else if (arg === '--allow-shrink') {
      allowShrink = true;
    } else if (arg === '--only-v2') {
      onlyV2 = true;
    } else if (arg === '--found') {
      found = true;
    } else if (arg === '--concurrency' || arg.startsWith('--concurrency=')) {
      const raw = arg === '--concurrency' ? argv[++i] : arg.slice('--concurrency='.length);
      if (raw === undefined || !/^\d+$/.test(raw)) {
        throw new Error(`invalid --concurrency value: ${String(raw ?? '')}`);
      }
      const n = Number(raw);
      if (n < 1 || n > MAX_CONCURRENCY) {
        throw new Error(`--concurrency must be between 1 and ${String(MAX_CONCURRENCY)}`);
      }
      concurrency = n;
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option: ${arg}`);
    } else if (out === null) {
      out = arg;
    } else {
      throw new Error(`unexpected argument: ${arg}`);
    }
  }
  if (check && (out !== null || dryRun)) throw new Error('--check takes no OUT or --dry-run');
  if (onlyV2 && allowShrink) throw new Error('--only-v2 takes no --allow-shrink: it has the live buildings or it is refused');
  if (found && (check || onlyV2 || allowShrink)) throw new Error('--found takes only OUT, --dry-run and --concurrency');
  return { out, dryRun, check, allowShrink, onlyV2, found, concurrency, help };
}

export function buildR2EuEndpoint(accountId) {
  const id = String(accountId ?? '').trim();
  if (!/^[a-z0-9-]+$/i.test(id)) {
    throw new Error('invalid R2 account id (expected alphanumeric characters or hyphens)');
  }
  return `https://${id}.eu.r2.cloudflarestorage.com`;
}

function accountIdFrom(env) {
  return env.R2_ACCOUNT_ID?.trim() || env.CLOUDFLARE_ACCOUNT_ID?.trim() || '';
}

export function resolveS3Config(env = process.env) {
  const accountId = accountIdFrom(env);
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const missing = [];
  if (!accountId) missing.push('R2_ACCOUNT_ID (or CLOUDFLARE_ACCOUNT_ID)');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (missing.length > 0) {
    throw new Error(`missing environment variables: ${missing.join(', ')}`);
  }
  return {
    endpoint: buildR2EuEndpoint(accountId),
    accessKeyId,
    secretAccessKey,
  };
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

function encodeUriSegment(segment) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function encodeS3Path(path) {
  return path.replace(/^\/+/, '').split('/').map(encodeUriSegment).join('/');
}

export function objectUrl(endpoint, bucket, key) {
  return new URL(`${endpoint.replace(/\/+$/, '')}/${encodeS3Path(`${bucket}/${key}`)}`);
}

function formatAmzDate(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/**
 * Signs an S3 GET or PUT Object request with AWS Signature Version 4 (AWS4-HMAC-SHA256).
 * Returns request headers (without `host`, which `fetch` sets from the URL).
 */
export function signS3Request({
  method,
  url,
  body = '',
  accessKeyId,
  secretAccessKey,
  contentType,
  contentEncoding,
  now = new Date(),
}) {
  const u = typeof url === 'string' ? new URL(url) : url;
  if (u.search) throw new Error('signS3Request does not support query parameters');
  const payloadHash = sha256Hex(body);
  const amzDate = formatAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);

  const canonicalMap = {
    host: u.host.toLowerCase(),
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) canonicalMap['content-type'] = contentType;
  if (contentEncoding) canonicalMap['content-encoding'] = contentEncoding;

  const entries = Object.entries(canonicalMap).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalHeaders = entries.map(([k, v]) => `${k}:${String(v).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = entries.map(([k]) => k).join(';');
  // URL leaves ' ( ) * ! raw in a path; SigV4 wants each segment encoded exactly once
  const canonicalUri = u.pathname.split('/').map((seg) => encodeUriSegment(decodeURIComponent(seg))).join('/');

  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${REGION}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, REGION);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const headers = {
    authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) headers['content-type'] = contentType;
  if (contentEncoding) headers['content-encoding'] = contentEncoding;

  return { authorization, amzDate, payloadHash, signedHeaders, canonicalRequest, stringToSign, headers };
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(attempt, retryAfterHeader) {
  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader.trim());
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.round(secs * 1000));
    }
  }
  const exp = RETRY_BASE_MS * (2 ** (attempt - 1));
  const jitter = Math.round(Math.random() * RETRY_BASE_MS);
  return Math.min(MAX_RETRY_AFTER_MS, exp + jitter);
}

function isRetryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

/** Sends one signed S3 request with retries; a GET answers with the bytes, 404 with null, any other failure throws. */
async function sendS3({
  method,
  endpoint,
  key,
  body,
  accessKeyId,
  secretAccessKey,
  contentType,
  contentEncoding,
  fetchFn = fetch,
  sleepFn = defaultSleep,
}) {
  const url = objectUrl(endpoint, BUCKET, key);
  for (let attempt = 1; ; attempt += 1) {
    const { headers } = signS3Request({ method, url, body, accessKeyId, secretAccessKey, contentType, contentEncoding });
    let res;
    try {
      res = await fetchFn(url.href, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
      // here, so that a connection lost in the middle of it is tried again too
      if (method === 'GET' && res.ok) return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) {
        const cause = err instanceof Error ? (err.cause?.code ?? err.cause?.message ?? err.message) : String(err);
        throw new Error(`S3 ${method} ${key}: cannot reach R2 (${String(cause)})`, { cause: err });
      }
      await sleepFn(retryDelayMs(attempt, null));
      continue;
    }
    if (res.ok) return res;
    if (method === 'GET' && res.status === 404) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 240);
    if (res.status === 401 || res.status === 403) {
      throw new Error(`R2 key refused (${String(res.status)}) on ${method} ${key}${detail ? `: ${detail}` : ''}`);
    }
    if (!isRetryableStatus(res.status) || attempt === MAX_ATTEMPTS) {
      throw new Error(`S3 ${method} ${key} failed (${String(res.status)})${detail ? `: ${detail}` : ''}`);
    }
    await sleepFn(retryDelayMs(attempt, res.headers.get('retry-after')));
  }
}

export async function putObjectS3(opts) {
  const res = await sendS3({ ...opts, method: 'PUT' });
  await res.body?.cancel().catch(() => {});
}

/** The object's bytes, or null when the key does not exist. */
export async function getObjectS3(opts) {
  return sendS3({ ...opts, method: 'GET' });
}

function parseManifest(bytes, where, form = 'v1') {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(`${where} ${manifestKey(form)} is not JSON`);
  }
}

/** The live manifest's bytes and parsed content, or null when the bucket has none. */
async function readLiveManifest({ config, form = 'v1', fetchFn, sleepFn }) {
  const bytes = await getObjectS3({ ...config, key: manifestKey(form), fetchFn, sleepFn });
  return bytes === null ? null : { bytes, manifest: parseManifest(bytes, 'the live', form) };
}

/**
 * Proves the key can read and write the bucket: reads the live manifest and puts the same bytes
 * back. Returns the live manifest, or null when the bucket has none (then nothing is written).
 */
export async function checkS3({ config, fetchFn = fetch, sleepFn = defaultSleep, log = console.log }) {
  const live = await readLiveManifest({ config, fetchFn, sleepFn });
  if (live === null) {
    log(`geo3d-upload: no ${manifestKey('v1')} in ${BUCKET} yet, nothing written`);
    return null;
  }
  const { buildingCount, generatedAt } = live.manifest;
  log(`geo3d-upload: live set has ${String(buildingCount)} buildings, generated ${String(generatedAt)}`);
  await putObjectS3({ ...config, key: manifestKey('v1'), body: live.bytes, contentType: 'application/json', fetchFn, sleepFn });
  log('geo3d-upload: the R2 key can read and write');
  return live.manifest;
}

/**
 * Throws when the new set has clearly fewer buildings than the live manifest (a truncated download
 * or a broken builder). No live manifest passes.
 */
export function assertNoShrink({ localCount, live, allowShrink }) {
  if (allowShrink || live === null) return;
  const liveCount = live.buildingCount;
  if (typeof liveCount !== 'number') {
    throw new Error(`the live manifest has no buildingCount; --allow-shrink overrides`);
  }
  if (typeof localCount !== 'number' || localCount < liveCount * MIN_SHRINK_RATIO) {
    throw new Error(
      `refusing to upload ${String(localCount)} buildings over the live set's ${String(liveCount)} ` +
        `(under ${String(MIN_SHRINK_RATIO * 100)} %); --allow-shrink overrides`,
    );
  }
}

/** A tile's JSON, whether or not `fetch` has unpacked it on the way. */
const textOf = (bytes) => (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes);

/**
 * Throws unless the freshly built v1/ is the live one: the same manifest but for when it was made, and the same bytes in tiles
 * from all over it. A newer archive has other buildings, and a v2/ of those would open other houses than the live v1/ does.
 */
export async function assertSameAsLive({ tiles, manifest, packed, config, fetchFn = fetch, sleepFn = defaultSleep }) {
  const built = parseManifest(await readFile(manifest), 'the new');
  const live = await readLiveManifest({ config, fetchFn, sleepFn });
  if (live === null) throw new Error('there is no live v1/manifest.json to hold v2/ against');
  for (const k of new Set([...Object.keys(built), ...Object.keys(live.manifest)])) {
    if (k !== 'generatedAt' && built[k] !== live.manifest[k]) throw new Error(`refusing to upload v2/: ${k} of its v1/ is ${String(built[k])}, of the live one ${String(live.manifest[k])}`);
  }
  const { buildingCount } = parseManifest(await readFile(packed), 'the new', 'v2');
  if (buildingCount !== built.buildingCount) {
    throw new Error(`refusing to upload v2/: it has ${String(buildingCount)} buildings, v1/ ${String(built.buildingCount)}`);
  }
  const apart = Math.max(1, Math.floor(tiles.length / SAMPLES));
  for (const { key, file } of tiles.filter((_, k) => k % apart === 0)) {
    const there = await getObjectS3({ ...config, key, fetchFn, sleepFn });
    if (there === null || !textOf(there).equals(textOf(await readFile(file)))) throw new Error(`refusing to upload v2/: ${key} is not what is live`);
  }
}

/** Puts the squares up, several at once, and stops at the first that fails. */
export async function uploadSquares({ tiles, config, concurrency = DEFAULT_CONCURRENCY, fetchFn = fetch, onProgress, sleepFn = defaultSleep }) {
  const total = tiles.length;
  let nextIndex = 0;
  let completed = 0;
  let firstError = null;

  const worker = async () => {
    while (!firstError && nextIndex < total) {
      const { key, file } = tiles[nextIndex];
      nextIndex += 1;
      try {
        await putObjectS3({ ...config, key, body: await readFile(file), contentType: 'application/json', contentEncoding: 'gzip', fetchFn, sleepFn });
        completed += 1;
        onProgress?.({ completed, total });
      } catch (err) {
        firstError ??= err;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  if (firstError) throw firstError;
}

export async function uploadTilesS3({
  tiles,
  manifest,
  form = 'v1',
  config,
  allowShrink = false,
  concurrency = DEFAULT_CONCURRENCY,
  fetchFn = fetch,
  onProgress,
  sleepFn = defaultSleep,
}) {
  const manifestBytes = await readFile(manifest);
  const live = await readLiveManifest({ config, form, fetchFn, sleepFn });
  assertNoShrink({
    localCount: parseManifest(manifestBytes, 'the new', form).buildingCount,
    live: live?.manifest ?? null,
    allowShrink,
  });

  await uploadSquares({ tiles, config, concurrency, fetchFn, onProgress, sleepFn });
  await putObjectS3({ ...config, key: manifestKey(form), body: manifestBytes, contentType: 'application/json', fetchFn, sleepFn });
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${String(m)}m ${String(rem).padStart(2, '0')}s` : `${String(rem)}s`;
}

function createProgressReporter() {
  const startMs = Date.now();
  const isTty = Boolean(process.stdout.isTTY);
  let lastReportMs = 0;

  return ({ completed, total }) => {
    const now = Date.now();
    const done = completed >= total;
    const minInterval = isTty ? 250 : 5000;
    if (!done && now - lastReportMs < minInterval && (isTty || completed % 2500 !== 0)) return;
    lastReportMs = now;
    const elapsedSec = Math.max(0.001, (now - startMs) / 1000);
    const rate = completed / elapsedSec;
    const pct = total > 0 ? ((completed / total) * 100).toFixed(1) : '100.0';
    const eta = rate > 0 ? formatDuration((total - completed) / rate) : '?';
    const line = `geo3d-upload: ${String(completed)}/${String(total)} tiles (${pct}%, ${rate.toFixed(0)}/s, ETA ${eta})`;
    if (isTty) {
      process.stdout.write(`\r${line}\x1b[K${done ? '\n' : ''}`);
    } else {
      console.log(line);
    }
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`geo3d-upload: ${err instanceof Error ? err.message : String(err)}`);
    console.error(USAGE);
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
    console.log('Needs R2_ACCOUNT_ID or CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY');
    console.log(`  --allow-shrink   Upload a set with under ${String(MIN_SHRINK_RATIO * 100)} % of the live buildings`);
    console.log('  --check          Read the live manifest and write it back, to prove the S3 key before a build');
    console.log(`  --concurrency N  Parallel S3 PUTs (default ${String(DEFAULT_CONCURRENCY)}, max ${String(MAX_CONCURRENCY)})`);
    console.log('  --only-v2        Upload v2/ alone, refused unless it is made of the buildings that the live v1/ has');
    console.log('  --found          Upload OUT/found/v1/ alone, what found.py read on the homes');
    console.log('  --dry-run        Validate tile directory and print upload plan without uploading');
    process.exit(0);
  }
  if (opts.check) {
    await checkS3({ config: resolveS3Config(process.env) });
    return;
  }
  if (!opts.out) {
    console.error(USAGE);
    process.exit(2);
  }

  if (opts.found) {
    const tiles = collectFound(opts.out);
    if (!opts.dryRun) await uploadSquares({ tiles, config: resolveS3Config(process.env), concurrency: opts.concurrency, onProgress: createProgressReporter() });
    console.log(`geo3d-upload: ${opts.dryRun ? 'would upload' : 'uploaded'} ${String(tiles.length)} squares of found/v1/`);
    return;
  }

  const sets = (opts.onlyV2 ? ['v2'] : ['v2', 'v1']).map((form) => ({ form, ...collectTiles(opts.out, form) }));
  const all = sets.map(({ form, tiles }) => `${String(tiles.length)} of ${form}`).join(', ');
  if (opts.dryRun) {
    const accountId = accountIdFrom(process.env);
    const target = accountId ? `${buildR2EuEndpoint(accountId)}/${BUCKET}` : `https://<account-id>.eu.r2.cloudflarestorage.com/${BUCKET}`;
    console.log(
      `geo3d-upload: tiles via S3, ${all} (concurrency ${String(opts.concurrency)}) -> ${target} (dry run)`,
    );
    process.exit(0);
  }
  const config = resolveS3Config(process.env);
  console.log(
    `geo3d-upload: tiles via S3, ${all} (concurrency ${String(opts.concurrency)}) -> ${config.endpoint}/${BUCKET}`,
  );
  if (opts.onlyV2) await assertSameAsLive({ ...collectTiles(opts.out), packed: sets[0].manifest, config });
  else {
    // before the first tile of either: v2/, which goes first, may have no live manifest of its own to be held against
    const { buildingCount } = parseManifest(await readFile(collectTiles(opts.out).manifest), 'the new');
    assertNoShrink({ localCount: buildingCount, live: (await readLiveManifest({ config }))?.manifest ?? null, allowShrink: opts.allowShrink });
  }
  for (const { form, tiles, manifest } of sets) {
    const startMs = Date.now();
    const report = createProgressReporter();
    let begun = false;
    try {
      await uploadTilesS3({
        tiles,
        manifest,
        form,
        config,
        // v2/ alone has been held against the live v1/ already, also when it finishes what an allowed shrink began
        allowShrink: opts.allowShrink || opts.onlyV2,
        concurrency: opts.concurrency,
        onProgress: (done) => {
          begun = true;
          report(done);
        },
      });
    } catch (err) {
      if (begun) console.error(`geo3d-upload: ${form}/ is not finished, so the live v1/ and v2/ may be of different sets: run it again`);
      throw err;
    }
    const elapsed = formatDuration((Date.now() - startMs) / 1000);
    console.log(`geo3d-upload: uploaded ${String(tiles.length)} tiles + ${manifestKey(form)} in ${elapsed}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`geo3d-upload: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

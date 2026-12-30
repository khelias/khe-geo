#!/usr/bin/env node
// Uploads pre-processed 500 m Geo3D LoD2 tiles (scripts/geo3d_tiles.py OUT) to the read-only R2 bucket
// taskukodu-geo3d (EU), putting v1/manifest.json last so a partial upload never advertises completion.
//
// Direct AWS SigV4 PUTs to the Cloudflare R2 EU S3 endpoint (https://<account-id>.eu.r2.cloudflarestorage.com),
// which has no cap like the 1,100 requests in 5 minutes of Cloudflare's REST API. Reads R2_ACCOUNT_ID (or
// CLOUDFLARE_ACCOUNT_ID), R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY from the environment. Refuses a set with
// under 95 % of the live manifest's buildings unless --allow-shrink is given.
//
//   --check  Reads the live v1/manifest.json and puts the same bytes back, so a key that cannot
//            write fails before an hour of building rather than after it.
//
// Usage: node scripts/geo3d-upload.mjs OUT [--dry-run] [--allow-shrink] [--concurrency N]
//        node scripts/geo3d-upload.mjs --check
import { createHash, createHmac } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUCKET = 'taskukodu-geo3d';
const DEFAULT_CONCURRENCY = 32;
const MAX_CONCURRENCY = 128;
const REGION = 'auto';
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 250;
const MAX_RETRY_AFTER_MS = 30_000;
const MANIFEST_KEY = 'v1/manifest.json';
const MIN_SHRINK_RATIO = 0.95;
const USAGE =
  'usage: node scripts/geo3d-upload.mjs OUT [--dry-run] [--allow-shrink] [--concurrency N]\n' +
  '       node scripts/geo3d-upload.mjs --check';

export function collectTiles(outDir) {
  const v1 = join(outDir, 'v1');
  if (!existsSync(v1)) throw new Error(`missing ${v1}`);
  const tiles = readdirSync(v1)
    .filter((name) => /^\d+_\d+\.json\.gz$/.test(name))
    .sort()
    .map((name) => ({ key: `v1/${name}`, file: join(v1, name) }));
  const manifest = join(outDir, MANIFEST_KEY);
  if (!existsSync(manifest)) throw new Error(`missing ${manifest}`);
  return { tiles, manifest };
}

export function parseArgs(argv) {
  let out = null;
  let dryRun = false;
  let check = false;
  let allowShrink = false;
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
  return { out, dryRun, check, allowShrink, concurrency, help };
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

/** Sends one signed S3 request with retries; a GET answers 404 with null, any other failure throws. */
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
  const res = await sendS3({ ...opts, method: 'GET' });
  return res === null ? null : Buffer.from(await res.arrayBuffer());
}

function parseManifest(bytes, where) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(`${where} ${MANIFEST_KEY} is not JSON`);
  }
}

/** The live manifest's bytes and parsed content, or null when the bucket has none. */
async function readLiveManifest({ config, fetchFn, sleepFn }) {
  const bytes = await getObjectS3({ ...config, key: MANIFEST_KEY, fetchFn, sleepFn });
  return bytes === null ? null : { bytes, manifest: parseManifest(bytes, 'the live') };
}

/**
 * Proves the key can read and write the bucket: reads the live manifest and puts the same bytes
 * back. Returns the live manifest, or null when the bucket has none (then nothing is written).
 */
export async function checkS3({ config, fetchFn = fetch, sleepFn = defaultSleep, log = console.log }) {
  const live = await readLiveManifest({ config, fetchFn, sleepFn });
  if (live === null) {
    log(`geo3d-upload: no ${MANIFEST_KEY} in ${BUCKET} yet, nothing written`);
    return null;
  }
  const { buildingCount, generatedAt } = live.manifest;
  log(`geo3d-upload: live set has ${String(buildingCount)} buildings, generated ${String(generatedAt)}`);
  await putObjectS3({ ...config, key: MANIFEST_KEY, body: live.bytes, contentType: 'application/json', fetchFn, sleepFn });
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
    throw new Error(`the live ${MANIFEST_KEY} has no buildingCount; --allow-shrink overrides`);
  }
  if (typeof localCount !== 'number' || localCount < liveCount * MIN_SHRINK_RATIO) {
    throw new Error(
      `refusing to upload ${String(localCount)} buildings over the live set's ${String(liveCount)} ` +
        `(under ${String(MIN_SHRINK_RATIO * 100)} %); --allow-shrink overrides`,
    );
  }
}

export async function uploadTilesS3({
  tiles,
  manifest,
  config,
  allowShrink = false,
  concurrency = DEFAULT_CONCURRENCY,
  fetchFn = fetch,
  onProgress,
  sleepFn = defaultSleep,
}) {
  const manifestBytes = await readFile(manifest);
  const live = await readLiveManifest({ config, fetchFn, sleepFn });
  assertNoShrink({
    localCount: parseManifest(manifestBytes, 'the new').buildingCount,
    live: live?.manifest ?? null,
    allowShrink,
  });

  const put = (key, body, contentEncoding) =>
    putObjectS3({ ...config, key, body, contentType: 'application/json', contentEncoding, fetchFn, sleepFn });
  const total = tiles.length;
  let nextIndex = 0;
  let completed = 0;
  let firstError = null;

  const worker = async () => {
    while (!firstError && nextIndex < total) {
      const tile = tiles[nextIndex];
      nextIndex += 1;
      try {
        await put(tile.key, await readFile(tile.file), 'gzip');
        completed += 1;
        onProgress?.({ completed, total });
      } catch (err) {
        firstError ??= err;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  if (firstError) throw firstError;
  await put(MANIFEST_KEY, manifestBytes);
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

  const { tiles, manifest } = collectTiles(opts.out);
  if (opts.dryRun) {
    const accountId = accountIdFrom(process.env);
    const target = accountId ? `${buildR2EuEndpoint(accountId)}/${BUCKET}` : `https://<account-id>.eu.r2.cloudflarestorage.com/${BUCKET}`;
    console.log(
      `geo3d-upload: ${String(tiles.length)} tiles via S3 (concurrency ${String(opts.concurrency)}) -> ${target} (dry run)`,
    );
    process.exit(0);
  }
  const config = resolveS3Config(process.env);
  console.log(
    `geo3d-upload: ${String(tiles.length)} tiles via S3 (concurrency ${String(opts.concurrency)}) -> ${config.endpoint}/${BUCKET}`,
  );
  const startMs = Date.now();
  await uploadTilesS3({
    tiles,
    manifest,
    config,
    allowShrink: opts.allowShrink,
    concurrency: opts.concurrency,
    onProgress: createProgressReporter(),
  });
  const elapsed = formatDuration((Date.now() - startMs) / 1000);
  console.log(`geo3d-upload: uploaded ${String(tiles.length)} tiles + v1/manifest.json in ${elapsed}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`geo3d-upload: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const hasFlag = (flag) => args.includes(flag);
const file = valueAfter('--file');
const limitRaw = valueAfter('--limit');
const limit = limitRaw === undefined ? Number.POSITIVE_INFINITY : Number(limitRaw);
const dryRun = hasFlag('--dry-run');
const baseUrl = (process.env.ISABELLA_BASE_URL ?? '').trim().replace(/\/+$/, '');
const token = (process.env.GENESIS_ADMIN_API_TOKEN ?? '').trim();
const statuses = new Set([
  'E0_UNVERIFIED', 'E1_SOURCE_FOUND', 'E2_CORROBORATED', 'E3_ACADEMICALLY_SUPPORTED',
  'E4_EMPIRICALLY_REPRODUCIBLE', 'E5_VALIDATED', 'E6_ESTABLISHED',
  'ED_DISPUTED', 'EX_REJECTED', 'DP_DEPRECATED',
]);

if (!file || !Number.isInteger(limit) && limit !== Number.POSITIVE_INFINITY || limit < 1) {
  console.error('Usage: node scripts/ingest-isabella-corpus.mjs --file <corpus.jsonl> [--limit N] [--dry-run]');
  process.exit(2);
}
if (!dryRun && (!baseUrl || !token)) {
  console.error('Set ISABELLA_BASE_URL and GENESIS_ADMIN_API_TOKEN, or use --dry-run.');
  process.exit(2);
}

const raw = await readFile(file, 'utf8');
const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(0, limit);
const ids = new Set();
const hashes = new Set();
const documents = [];
const errors = [];

for (let index = 0; index < lines.length; index += 1) {
  const lineNumber = index + 1;
  try {
    const item = JSON.parse(lines[index]);
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('record must be an object');
    if (typeof item.id !== 'string' || !item.id.trim() || item.id.length > 200) throw new Error('id is missing or invalid');
    if (typeof item.text !== 'string' || !item.text.trim() || item.text.length > 2_000_000) throw new Error('text is missing or exceeds 2,000,000 characters');
    if (ids.has(item.id)) throw new Error('duplicate id in input file');
    const contentHash = createHash('sha256').update(item.text.normalize('NFC').replace(/\r\n?/g, '\n').trim(), 'utf8').digest('hex');
    if (hashes.has(contentHash)) throw new Error('duplicate content hash in input file');
    ids.add(item.id);
    hashes.add(contentHash);

    const metadata = item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
      ? { ...item.metadata }
      : {};
    for (const field of ['title', 'source', 'url', 'license', 'language', 'publishedAt']) {
      if (metadata[field] !== undefined && (typeof metadata[field] !== 'string' || metadata[field].length > 2_000)) {
        throw new Error('invalid metadata field: ' + field);
      }
    }
    if (metadata.url !== undefined) {
      const url = new URL(metadata.url);
      if (url.protocol !== 'https:') throw new Error('metadata.url must use HTTPS');
    }
    if (metadata.epistemicStatus !== undefined && !statuses.has(metadata.epistemicStatus)) {
      throw new Error('invalid epistemicStatus');
    }
    if (metadata.tags !== undefined &&
        (!Array.isArray(metadata.tags) || metadata.tags.length > 24 ||
         metadata.tags.some((tag) => typeof tag !== 'string' || tag.length > 80))) {
      throw new Error('metadata.tags must contain at most 24 strings of <= 80 characters');
    }
    documents.push({ id: item.id.trim(), text: item.text, metadata, contentHash, lineNumber });
  } catch (error) {
    errors.push({ line: lineNumber, reason: error instanceof Error ? error.message : 'invalid record' });
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error('INVALID line=' + error.line + ' reason=' + error.reason);
  console.error('Validation failed; no documents were sent. Fix the JSONL and rerun.');
  process.exit(1);
}

console.log(JSON.stringify({
  mode: dryRun ? 'dry-run' : 'ingest',
  inputRecords: lines.length,
  validRecords: documents.length,
  uniqueContentHashes: hashes.size,
  estimatedPayloadChars: documents.reduce((sum, doc) => sum + doc.text.length, 0),
}, null, 2));

if (dryRun) {
  console.log('Validation only. No network requests were made.');
  process.exit(0);
}

let indexedInProcess = 0;
let duplicates = 0;
let failed = 0;

for (const doc of documents) {
  let response;
  let body;
  for (let attempt = 0; attempt <= 3; attempt += 1) {
    try {
      response = await fetch(baseUrl + '/api/v1/isabella/rag/add', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ id: doc.id, text: doc.text, metadata: doc.metadata }),
        signal: AbortSignal.timeout(30_000),
      });
      body = await response.json().catch(() => ({}));
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 3) break;
    } catch (error) {
      if (attempt === 3) {
        console.error('FAILED id=' + doc.id + ' reason=' + (error instanceof Error ? error.message : 'network error'));
        failed += 1;
        response = undefined;
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
  }
  if (!response) continue;
  if (response.status === 201 && body.success === true) {
    indexedInProcess += 1;
    console.log('INDEXED_IN_PROCESS id=' + doc.id + ' hash=' + doc.contentHash);
  } else if (response.status === 409) {
    duplicates += 1;
    console.log('DUPLICATE id=' + doc.id + ' reason=' + (body.reason ?? 'already indexed'));
  } else {
    failed += 1;
    console.error('FAILED id=' + doc.id + ' http=' + response.status + ' code=' + (body.error ?? body.reason ?? 'unknown'));
  }
}

console.log(JSON.stringify({ attempted: documents.length, indexedInProcess, duplicates, failed }, null, 2));
if (failed > 0) process.exitCode = 1;

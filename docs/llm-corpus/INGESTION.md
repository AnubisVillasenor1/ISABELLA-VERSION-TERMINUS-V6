# Ingesting the Isabella corpus

The native runtime exposes an authenticated ingestion endpoint at `POST /api/v1/isabella/rag/add`. This script validates a JSONL corpus locally before sending records to the endpoint.

## Input format

One JSON object per line:

```json
{"id":"paper-rag-001","text":"Full extracted document text...","metadata":{"title":"Paper title","source":"arXiv","url":"https://arxiv.org/abs/2005.11401","license":"verify-at-source","language":"en","publishedAt":"2020","epistemicStatus":"E1_SOURCE_FOUND","tags":["rag","retrieval"]}}
```

Use full extracted text, not only titles or DOI metadata, if the record is intended to count as a full-text corpus document. Confirm the rights and access terms before extracting, storing or redistributing each source. The endpoint accepts HTTPS source URLs only. The source URL is metadata; the server does not fetch it.

## Validate and ingest

```bash
node scripts/ingest-isabella-corpus.mjs --file ./corpus/approved-documents.jsonl --dry-run
ISABELLA_BASE_URL=https://your-isabella-host.example \
GENESIS_ADMIN_API_TOKEN='...' \
node scripts/ingest-isabella-corpus.mjs --file ./corpus/approved-documents.jsonl
```

The script rejects invalid records and duplicate IDs/content hashes within the input before sending any requests. Requests are sequential and bounded; duplicate responses are counted separately from failures.

## Operational limitation

The current `SovereignRagStore` is process-local memory. Successful ingestion into a running process does **not** survive restart or guarantee availability across serverless instances. Do not use this endpoint as a production knowledge service until the durable corpus backend and startup hydration are implemented and tested. The research library in Undermind is a separate scholarly workspace, not automatically connected to Isabella's runtime.

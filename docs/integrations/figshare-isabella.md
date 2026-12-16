# Figshare integration for Isabella AI

**Status:** implementation candidate on `feat/native-corpus-hybrid-rag-v1`; runtime validation and Vercel environment binding remain pending.

## Purpose

Use Figshare as a research-output and metadata service, not as the runtime's sole knowledge store. The integration supports:

- checking whether the server-side token is configured without returning it;
- listing private account article metadata;
- reading a private account article by ID;
- creating a private Figshare draft for an explicitly authorized operator.

The API does not upload files, publish records, overwrite existing published items, or automatically claim that a DOI has been minted. Those actions remain out of scope until separately implemented and tested.

## Environment variables

- `FIGSHARE_API_TOKEN`: encrypted/sensitive Vercel environment variable. Never use a `NEXT_PUBLIC_` or client-side prefix.
- `FIGSHARE_API_BASE_URL`: optional HTTPS API base URL; defaults to `https://api.figshare.com/v2`. Only configure an institutional API endpoint if its official documentation confirms the correct base URL.

Use Production, Preview and Development targets only where the integration is intended to run. Keep different credentials separated by environment where possible. Do not commit values to `.env.example`, logs, screenshots or source control.

## Endpoints

All routes require `GENESIS_ADMIN_API_TOKEN` and the application's rate limiter.

- `GET /api/v1/figshare/status` — reports configuration/capabilities, never the token.
- `GET /api/v1/figshare/articles?page=1&pageSize=20` — private account article metadata.
- `GET /api/v1/figshare/articles/:id` — one private account article.
- `POST /api/v1/figshare/drafts` — creates a private draft; it does not upload files or publish.

Example draft body:

```json
{
  "title": "TAMV research corpus — review draft",
  "description": "Curated research corpus metadata prepared for human review.",
  "defined_type": 3,
  "tags": ["TAMV", "Isabella AI", "open science"],
  "references": ["https://doi.org/10.5281/zenodo.20606361"]
}
```

The default `defined_type` is Figshare's dataset type (3); validate the desired item type against the target Figshare portal before using a different numeric value.

## Research pipeline

Recommended sequence:

1. register source metadata and canonical identifiers in the TAMV evidence/catalog layer;
2. validate source existence, DOI/URL, publication metadata, licensing and duplicate hashes;
3. prepare an approved JSONL corpus with source-level epistemic status;
4. run corpus ingestion in dry-run mode, then ingest only approved records;
5. create a Figshare draft from the curated release metadata;
6. attach files through a separately tested upload workflow and review file rights;
7. publish manually after human review, then record the DOI, version and public URL in the evidence ledger.

A Figshare token proves access to an account API; it does not prove ownership/licensing of every source, scientific validity, persistent RAG storage or a successful publication. The current RAG implementation is process-local and is not a durable multi-instance corpus.

# M.U.O.-TAMV — runtime integration contract

## Wired in this branch

- `GET /api/v1/governance/muo/status`: reports protocol and current enforcement boundary.
- `POST /api/v1/governance/muo/evaluate`: requires the existing `GENESIS_ADMIN_API_TOKEN` authorization mechanism, validates the request envelope, runs the deterministic M.U.O. gate and appends the decision to the process BookPI ledger before returning the result.
- An audit append failure returns HTTP 503 and a rejection response; the route does not report a successful decision without its audit append.
- The endpoint is registered in the Express application in `src/server.ts`.

## Request contract

The POST body must include federation, level, sublevel, mode, intent, identity, authority scope, accepted policy/version/license, evidence references and SHA-256-shaped hashes, safety/TIME UP state, and requested action. Invalid envelopes return `400 MUO_INVALID_CONTEXT`; a policy rejection returns HTTP 403; an allowed evaluation returns HTTP 200.

## Non-negotiable production boundary

This route evaluates authorization and records an adjudication. It **does not** execute arbitrary tools, publish content, settle funds, train a model, or deploy a release. A SHA-256-shaped string is a format check, not proof that the underlying evidence is authentic. Identity, authority, evidence provenance, and TIME UP signals must be supplied by trusted server-side integrations before this endpoint can be used as a production execution gate.

The current BookPI integration calls the repository's configured `bookPiLedger.append` sink. Its durability and cross-process guarantees depend on the active BookPI storage configuration; this change does not assert that the ledger is externally anchored or globally replicated.

## Required next integration layer

1. Bind request identity to the authenticated TAMV session or signed service identity; do not trust client-provided identity fields.
2. Resolve action scopes from the authoritative permissions store, not request JSON or a global blanket scope.
3. Verify evidence references against the evidence store and recompute content digests server-side.
4. Resolve safety/TIME UP from the live safety service, not client-provided booleans.
5. Add an idempotent execution dispatcher for explicitly registered action handlers, with per-action authorization, bounded retries, compensating/rollback semantics, and durable outbox delivery.
6. Persist BookPI decisions transactionally with execution intents and test restart/replay, concurrency, and partial-failure behavior against the actual production database.
7. Integrate model learning and deployment as separate promotion workflows with independent approvals and verifiable release evidence.

## Verification status

The GitHub Actions runs triggered by this branch are the authoritative validation source. A passing typecheck/build alone does not establish live credentials, production database configuration, cross-repository service authentication, deployment health, or end-to-end execution.

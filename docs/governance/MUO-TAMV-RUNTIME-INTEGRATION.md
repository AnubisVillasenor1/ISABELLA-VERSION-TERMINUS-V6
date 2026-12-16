# M.U.O.-TAMV — runtime integration contract

## Wired in this branch

- `GET /api/v1/governance/muo/status`: requires the admin bearer token and reports enforcement configuration without returning secrets.
- `POST /api/v1/governance/muo/evaluate`: authenticates with the existing `GENESIS_ADMIN_API_TOKEN` mechanism, validates the request envelope, derives authority and policy from server-side configuration, resolves evidence against existing BookPI events, reads the live runtime kill-switch state and requires an explicit TIME UP clear signal.
- The adjudication is appended asynchronously to the dedicated pipeline BookPI storage before the HTTP response. In production, only the shared PostgreSQL backend is accepted; memory/local JSONL causes HTTP 503. An append failure returns HTTP 503; the route never reports an allowed result when audit persistence fails.
- The endpoint is registered in the Express application in `src/server.ts`.

## Request contract

The POST body contains only the route, mode, intent, selected license, requested action and BookPI evidence event IDs:

```json
{
  "federation": "F1",
  "level": "L2",
  "sublevel": "P3",
  "mode": "online",
  "intent": "scientific_documentation",
  "license": "CC-BY-4.0",
  "requestedAction": "read",
  "evidenceRefs": ["existing-bookpi-event-id"]
}
```

The route deliberately ignores client-supplied identity, authority scopes, policy acceptance, evidence hashes and safety booleans. The trusted runtime derives:
- Principal: `service:genesis-admin-api-token` after the existing bearer-token check.
- Allowed action scopes: `MUO_ADMIN_SCOPES` (comma-separated explicit action list).
- Accepted licenses: `MUO_ACCEPTED_LICENSES` (comma-separated allowlist).
- Policy version: `MUO_POLICY_VERSION`.
- Evidence: existing BookPI event IDs and their stored hashes.
- Safety: the shared runtime kill switch plus `TIME_UP_STATUS=CLEAR`.

Missing policy configuration, missing scopes, an unknown BookPI reference, a halted kill switch or an absent/unclear TIME UP signal results in REJECT. Configure these values through the deployment's secret/configuration system, not in source code. Do not grant `financial_settlement`, `publish`, `learn` or `deploy` until their respective real execution adapters, authorization policy and independent approvals are implemented and tested.

## Production boundary

This route evaluates authorization and records an adjudication. It does **not** execute arbitrary tools, publish content, settle funds, train a model or deploy a release. A digest validates integrity only when recomputed from a trusted stored record; a SHA-256-shaped client string is not proof of authenticity.

The MUO route appends to `pipelineBookPi.storage` and resolves evidence from both the legacy ledger and pipeline ledger. Production requires `pipelineBookPi.backend === 'POSTGRES'`. This provides shared durable audit storage when correctly configured, but does not assert WORM immutability or transactional coupling to downstream actions.

## Remaining integration work

1. Bind interactive end-user identities to the authoritative TAMV session or signed service identity; the current route authenticates the privileged admin service principal.
2. Replace the deployment-level action allowlist with authoritative per-principal/per-tenant policy once the identity/permissions store is selected.
3. Extend evidence verification to the canonical evidence store and recompute source-content digests where applicable; current resolution is limited to existing BookPI events.
4. Add an idempotent execution dispatcher for explicitly registered action handlers, with per-action authorization, bounded retries, durable outbox delivery and compensation semantics.
5. Persist BookPI decisions transactionally with execution intents and test restart/replay, concurrency and partial failures against the actual production database.
6. Integrate TINA/IKES as trusted intent and knowledge adapters, and keep memory learning separate from production promotion.
7. Integrate payment provider settlement and 75/25 reconciliation, offline queue/signature verification and release promotion as separately audited workflows.

## Verification status

Run the repository's authoritative CI, typecheck, test suite and build before approving or merging. A passing build does not prove that production credentials, persistent storage, external service authentication, deployment health or end-to-end execution are configured.

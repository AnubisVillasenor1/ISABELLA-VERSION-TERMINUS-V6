# TAMV evolution registry connector

## Purpose

This integration lets the Isabella server read the versioned technical-operational evolution registry maintained by TAMV Online Network. It is read-only: ingesting registry data does not grant capabilities, approve a change, execute tools, or change Isabella's policy state.

## Contract

- Upstream endpoint: `GET /api/v1/governance/evolution`
- Consumer endpoint: `GET /api/v1/integrations/tamv/evolution`
- Registry schema: `tamv-evolution-registry/v1`
- Authentication upstream: server-side Bearer token, at least 32 characters
- Authentication at Isabella: existing `GENESIS_ADMIN_API_TOKEN` route gate
- Upstream transport: HTTPS only, except loopback HTTP for local development
- Timeout: 5 seconds
- Maximum response size: 1,000,000 bytes
- Redirects: rejected
- Cache: disabled
- Validation: schema version, required fields, unique system IDs, bounded record count and typed evidence/blocker arrays

## Required server environment

`TAMV_EVOLUTION_REGISTRY_URL` must contain the exact HTTPS URL ending in `/api/v1/governance/evolution`, without query parameters, fragments, or embedded credentials.

`TAMV_EVOLUTION_API_TOKEN` must be the same high-entropy secret configured for the upstream TAMV endpoint. Store it only in each service's deployment secret manager. Never use `NEXT_PUBLIC_*`, put it in a browser request, log it, or commit the value.

If configuration is absent or invalid, the connector fails closed. Upstream authentication errors map to a stable error code; upstream response bodies and secrets are never returned to clients.

## Deployment sequence

1. Generate a unique random token of at least 32 characters.
2. Configure it in the TAMV server secret manager and in the Isabella server secret manager.
3. Set `TAMV_EVOLUTION_REGISTRY_URL` to the exact deployed TAMV endpoint.
4. Deploy both changes to a non-production environment.
5. Test missing configuration (503), wrong token (502 upstream-auth mapping), valid token (200), invalid schema (502), timeout/network failure (503), and response-size rejection.
6. Verify that the public route gate rejects unauthenticated callers.
7. Promote only after test suite, typecheck, lint, build and a runtime smoke test pass.

## Interpretation limits

The connector reports what the registry publishes. It does not independently verify the implementation state, test results, deployment state or third-party claims of each registered system. The registry's evidence policy remains authoritative for those distinctions; a successful fetch is only evidence that the API exchange succeeded.

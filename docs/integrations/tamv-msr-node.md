# Isabella ↔ TAMV MSR node connector

This integration is an authenticated, rate-limited server-side proxy for the TAMV MSR 0.1.x single-node pilot API.

## Configuration (server-side only)

- `TAMV_MSR_NODE_URL`: HTTPS origin of the MSR node; HTTP is allowed only for loopback development.
- `TAMV_MSR_CHAIN`: trusted 64-character lowercase hexadecimal genesis hash obtained through a separate trusted channel.
- `GENESIS_ADMIN_API_TOKEN`: existing Isabella administrator credential required by all proxy routes.

Never use `VITE_` or expose these values to browser code. The route checks the upstream chain pin and forwards only already-signed transaction envelopes; it never signs or stores user/governance keys.

## Routes

- `GET /api/v1/integrations/tamv/msr/info`
- `GET /api/v1/integrations/tamv/msr/balance/:cellId`
- `GET /api/v1/integrations/tamv/msr/proof/:entryHash`
- `POST /api/v1/integrations/tamv/msr/transactions`

All routes require admin authorization and the shared rate limiter. Responses are no-store and errors use stable codes without relaying upstream response bodies.

## Acceptance and limitations

The connector rejects wrong-chain envelopes, remote HTTP, URL credentials, redirects, invalid JSON, responses larger than 1 MiB, and malformed schemas. A 201 response means the MSR node accepted the signed transaction; it does not mean the entry is externally anchored or that the single-node pilot is decentralized.

A deployment must configure the two MSR variables and admin token in the server's secret manager, pin the chain through a trusted out-of-band channel, deploy the Python MSR node behind HTTPS, and run a staging smoke test. No production secrets are configured by this change.

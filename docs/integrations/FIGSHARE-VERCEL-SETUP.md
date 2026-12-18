# Vercel setup: Figshare API token

1. Open the Vercel project that actually deploys Isabella's runtime (not a similarly named TAMV web project).
2. In **Settings → Environment Variables**, create `FIGSHARE_API_TOKEN` with type **Sensitive/Encrypted**.
3. Add it only to the environments that need Figshare access. Prefer separate tokens per environment if Figshare supports the required account workflow.
4. Optionally set `FIGSHARE_API_BASE_URL=https://api.figshare.com/v2`; omit it for the default Figshare.com API.
5. Confirm `GENESIS_ADMIN_API_TOKEN` is also configured. It protects the Isabella routes and is distinct from the Figshare credential.
6. Redeploy the project so the runtime receives the updated environment.
7. Call `GET /api/v1/figshare/status` with the admin bearer token. The response should report `configured: true`; it must never reveal the token.
8. Call `GET /api/v1/figshare/articles` to validate upstream access. Do not create drafts or publish test records without an explicit operator decision.

## Secret safety

Never paste the token into chat, commit it, expose it in a browser bundle, use a `NEXT_PUBLIC_` variable, or print it in logs. If a token has been exposed, revoke it at Figshare and create a replacement.

## Current automation limitation

Vercel connection access must be granted to the team that owns the actual deployment project before the environment can be inspected or modified automatically. Do not mark the variable as configured until the Vercel dashboard or a secret-safe status check confirms it.

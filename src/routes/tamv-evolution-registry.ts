import type { Application, Request, Response } from 'express';
import type { FixedWindowRateLimiter } from '../security/rate-limit';
import {
  fetchTamvEvolutionRegistry,
  TamvEvolutionConnectorError,
} from '../integrations/tamv-evolution-registry';

export interface TamvEvolutionRouteDeps {
  readonly app: Application;
  readonly enforceRateLimit: (
    req: Request,
    res: Response,
    limiter: FixedWindowRateLimiter,
    bucket: string
  ) => boolean;
  readonly rateLimiter: FixedWindowRateLimiter;
  readonly authorizeAdmin: (req: Request, res: Response) => boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch;
}

export function registerTamvEvolutionRoutes(deps: TamvEvolutionRouteDeps): void {
  deps.app.get('/api/v1/integrations/tamv/evolution', async (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'tamv-evolution-registry')) return;

    try {
      const result = await fetchTamvEvolutionRegistry(
        deps.env ?? process.env,
        deps.fetchImpl ?? fetch
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json({
        success: true,
        integration: 'tamv-evolution-registry',
        schemaVersion: result.registry.schema_version,
        systemCount: result.registry.systems.length,
        fetchedAt: result.fetchedAt,
        source: result.source,
        registry: result.registry,
      });
    } catch (error) {
      const code =
        error instanceof TamvEvolutionConnectorError
          ? error.code
          : 'TAMV_EVOLUTION_UPSTREAM_UNAVAILABLE';
      const status =
        code === 'TAMV_EVOLUTION_NOT_CONFIGURED'
          ? 503
          : code === 'TAMV_EVOLUTION_UNAUTHORIZED'
            ? 502
            : code === 'TAMV_EVOLUTION_URL_INVALID'
              ? 503
              : code === 'TAMV_EVOLUTION_RESPONSE_INVALID'
                ? 502
                : 503;
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).json({ success: false, error: code });
    }
  });
}

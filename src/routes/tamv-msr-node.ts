import type { Application, Request, Response } from 'express';
import type { FixedWindowRateLimiter } from '../security/rate-limit';
import {
  TamvMsrConnectorError,
  TamvMsrNodeClient,
  type MSRSignedTransaction,
} from '../integrations/tamv-msr-node';

export interface TamvMsrRoutesDeps {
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

function statusFor(code: string): number {
  if (code === 'TAMV_MSR_NOT_CONFIGURED' || code === 'TAMV_MSR_URL_INVALID') return 503;
  if (code === 'TAMV_MSR_REQUEST_INVALID') return 400;
  if (code === 'TAMV_MSR_CHAIN_MISMATCH') return 409;
  if (code === 'TAMV_MSR_RESPONSE_INVALID' || code === 'TAMV_MSR_UPSTREAM_HTTP') return 502;
  return 503;
}
function fail(res: Response, error: unknown): void {
  const code = error instanceof TamvMsrConnectorError ? error.code : 'TAMV_MSR_UNAVAILABLE';
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res
    .status(error instanceof TamvMsrConnectorError ? statusFor(code) : 503)
    .json({ success: false, error: code });
}

export function registerTamvMsrRoutes(deps: TamvMsrRoutesDeps): void {
  const client = () => new TamvMsrNodeClient(deps.env ?? process.env, deps.fetchImpl ?? fetch);
  const guard = (req: Request, res: Response): boolean => {
    if (!deps.authorizeAdmin(req, res)) return false;
    return deps.enforceRateLimit(req, res, deps.rateLimiter, 'tamv-msr-node');
  };

  deps.app.get('/api/v1/integrations/tamv/msr/info', async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const info = await client().getInfo();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json({ success: true, integration: 'tamv-msr-node', ...info });
    } catch (error) {
      fail(res, error);
    }
  });

  deps.app.get('/api/v1/integrations/tamv/msr/balance/:cellId', async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const balance = await client().getBalance(req.params.cellId ?? '');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json({ success: true, integration: 'tamv-msr-node', ...balance });
    } catch (error) {
      fail(res, error);
    }
  });

  deps.app.get('/api/v1/integrations/tamv/msr/proof/:entryHash', async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const proof = await client().getInclusionProof(req.params.entryHash ?? '');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json({ success: true, integration: 'tamv-msr-node', proof });
    } catch (error) {
      fail(res, error);
    }
  });

  deps.app.post('/api/v1/integrations/tamv/msr/transactions', async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const result = await client().submitSignedTransaction(req.body as MSRSignedTransaction);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(201).json({ success: true, integration: 'tamv-msr-node', receipt: result });
    } catch (error) {
      fail(res, error);
    }
  });
}

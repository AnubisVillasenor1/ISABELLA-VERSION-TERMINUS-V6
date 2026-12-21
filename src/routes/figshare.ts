import type { Application, Request, Response } from 'express';
import type { FixedWindowRateLimiter } from '../security/rate-limit';
import { BoundedBodyError, readBoundedText } from '../http/bounded-response';
import { FigshareApiError, FigshareClient, type FigshareDraftInput } from '../figshare/client';

export const FIGSHARE_ROUTES_VERSION = '1.0.0' as const;

export interface FigshareRouteDeps {
  readonly app: Application;
  readonly enforceRateLimit: (
    req: Request,
    res: Response,
    limiter: FixedWindowRateLimiter,
    bucket: string
  ) => boolean;
  readonly rateLimiter: FixedWindowRateLimiter;
  readonly authorizeAdmin: (req: Request, res: Response) => boolean;
  readonly client?: FigshareClient;
}

function respondError(res: Response, error: unknown): void {
  if (error instanceof FigshareApiError) {
    res.status(error.status === 429 ? 429 : 502).json({ success: false, error: error.code });
    return;
  }
  const message = error instanceof Error ? error.message : 'FIGSHARE_REQUEST_FAILED';
  const validation =
    message.startsWith('FIGSHARE_') &&
    (message.endsWith('_INVALID') ||
      message.endsWith('_UNSAFE') ||
      message === 'FIGSHARE_TOKEN_NOT_CONFIGURED');
  res
    .status(validation ? (message === 'FIGSHARE_TOKEN_NOT_CONFIGURED' ? 503 : 400) : 502)
    .json({ success: false, error: validation ? message : 'FIGSHARE_REQUEST_FAILED' });
}

/**
 * Figshare endpoints are operator-only because they expose private account metadata
 * and allow creating drafts. There is deliberately no endpoint to publish or upload
 * arbitrary files. Publication remains a separate, explicit human-controlled action.
 */
export function registerFigshareRoutes(deps: FigshareRouteDeps): void {
  const client = deps.client ?? new FigshareClient();

  deps.app.get('/api/v1/figshare/status', (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'figshare-status')) return;
    res.json({
      success: true,
      version: FIGSHARE_ROUTES_VERSION,
      configured: client.isConfigured(),
      api: 'Figshare REST API v2',
      capabilities: {
        listPrivateArticles: client.isConfigured(),
        readPrivateArticle: client.isConfigured(),
        createPrivateDraft: client.isConfigured(),
        uploadFiles: false,
        publish: false,
      },
      disclosure: 'CAPABILITY ≠ AUTHORITY ≠ EXECUTION ≠ EVIDENCE ≠ PRODUCTION',
    });
  });

  deps.app.get('/api/v1/figshare/articles', async (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'figshare-articles')) return;
    const page = typeof req.query.page === 'string' ? Number(req.query.page) : 1;
    const pageSize = typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : 20;
    try {
      const articles = await client.listMyArticles(page, pageSize);
      res.json({ success: true, count: articles.length, page, pageSize, articles });
    } catch (error) {
      respondError(res, error);
    }
  });

  deps.app.get('/api/v1/figshare/articles/:id', async (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'figshare-article')) return;
    const id = Number(req.params.id);
    try {
      const article = await client.getMyArticle(id);
      res.json({ success: true, article });
    } catch (error) {
      respondError(res, error);
    }
  });

  deps.app.post('/api/v1/figshare/drafts', async (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'figshare-draft')) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.title !== 'string' || typeof body.description !== 'string') {
      res.status(400).json({ success: false, error: 'FIGSHARE_TITLE_AND_DESCRIPTION_REQUIRED' });
      return;
    }
    const input: FigshareDraftInput = {
      title: body.title,
      description: body.description,
      ...(typeof body.defined_type === 'number' ? { defined_type: body.defined_type } : {}),
      ...(Array.isArray(body.tags) ? { tags: body.tags as string[] } : {}),
      ...(Array.isArray(body.references) ? { references: body.references as string[] } : {}),
    };
    try {
      const article = await client.createDraft(input);
      res.status(201).json({
        success: true,
        published: false,
        filesUploaded: false,
        article,
      });
    } catch (error) {
      respondError(res, error);
    }
  });
}

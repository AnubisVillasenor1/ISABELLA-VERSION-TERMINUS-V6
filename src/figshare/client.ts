import { BoundedBodyError, readBoundedText } from '../http/bounded-response';

export const FIGSHARE_API_VERSION = 'v2' as const;
export const DEFAULT_FIGSHARE_API_BASE_URL = 'https://api.figshare.com/v2' as const;
const MAX_RESPONSE_BYTES = 512 * 1024;

export interface FigshareArticleSummary {
  readonly id: number;
  readonly title: string;
  readonly doi?: string;
  readonly url_public_html?: string;
  readonly url_private_api?: string;
  readonly published_date?: string | null;
  readonly modified_date?: string | null;
  readonly defined_type?: number;
  readonly tags?: readonly string[];
}

export interface FigshareDraftInput {
  readonly title: string;
  readonly description: string;
  readonly defined_type?: number;
  readonly tags?: readonly string[];
  readonly references?: readonly string[];
}

export interface FigshareClientOptions {
  readonly token?: string;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export class FigshareApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super('FIGSHARE_API_' + status + ':' + code);
    this.name = 'FigshareApiError';
    this.status = status;
    this.code = code;
  }
}

function normalizeBaseUrl(value: string | undefined): string {
  const raw = (value ?? DEFAULT_FIGSHARE_API_BASE_URL).trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('FIGSHARE_BASE_URL_INVALID');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('FIGSHARE_BASE_URL_UNSAFE');
  }
  return url.toString().replace(/\/$/, '');
}

function validateArticleId(id: number): number {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('FIGSHARE_ARTICLE_ID_INVALID');
  return id;
}

function validateDraft(input: FigshareDraftInput): FigshareDraftInput {
  const title = input.title.trim();
  const description = input.description.trim();
  if (title.length < 3 || title.length > 200) throw new Error('FIGSHARE_TITLE_INVALID');
  if (description.length < 10 || description.length > 100_000) {
    throw new Error('FIGSHARE_DESCRIPTION_INVALID');
  }
  const definedType = input.defined_type ?? 3;
  if (!Number.isInteger(definedType) || definedType < 1 || definedType > 100) {
    throw new Error('FIGSHARE_DEFINED_TYPE_INVALID');
  }
  const tags = input.tags ?? [];
  if (
    !Array.isArray(tags) ||
    tags.length > 20 ||
    tags.some((tag) => typeof tag !== 'string' || tag.trim().length < 1 || tag.trim().length > 100)
  ) {
    throw new Error('FIGSHARE_TAGS_INVALID');
  }
  const references = input.references ?? [];
  if (
    !Array.isArray(references) ||
    references.length > 100 ||
    references.some(
      (ref) => typeof ref !== 'string' || ref.trim().length < 1 || ref.trim().length > 2_000
    )
  ) {
    throw new Error('FIGSHARE_REFERENCES_INVALID');
  }
  return {
    title,
    description,
    defined_type: definedType,
    tags: tags.map((tag) => tag.trim()),
    references: references.map((ref) => ref.trim()),
  };
}

/**
 * Minimal Figshare v2 client. The token is only sent to the configured HTTPS API
 * origin. Responses and exceptions never include the token. Draft creation is
 * intentionally separate from file upload and publication.
 */
export class FigshareClient {
  private readonly token: string;
  private readonly baseUrlValue: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: FigshareClientOptions = {}) {
    this.token = (options.token ?? process.env.FIGSHARE_API_TOKEN ?? '').trim();
    this.baseUrlValue = (
      options.baseUrl ??
      process.env.FIGSHARE_API_BASE_URL ??
      DEFAULT_FIGSHARE_API_BASE_URL
    ).trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = Math.max(1_000, Math.min(30_000, options.timeoutMs ?? 10_000));
  }

  isConfigured(): boolean {
    return this.token.length >= 16;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.isConfigured()) throw new Error('FIGSHARE_TOKEN_NOT_CONFIGURED');
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('..')) {
      throw new Error('FIGSHARE_PATH_INVALID');
    }
    const response = await this.fetchImpl(normalizeBaseUrl(this.baseUrlValue) + path, {
      ...init,
      headers: {
        accept: 'application/json',
        authorization: 'token ' + this.token,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
    });
    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // El cuerpo de error no se lee ni se propaga.
      }
      // Do not propagate response bodies: upstream errors can contain sensitive data.
      throw new FigshareApiError(
        response.status,
        response.status === 401 || response.status === 403
          ? 'AUTHORIZATION_FAILED'
          : response.status === 429
            ? 'RATE_LIMITED'
            : 'REQUEST_FAILED'
      );
    }
    if (response.status === 204) return undefined as T;
    let text: string;
    try {
      text = await readBoundedText(response, MAX_RESPONSE_BYTES);
    } catch (error) {
      throw new FigshareApiError(
        response.status,
        error instanceof BoundedBodyError && error.code === 'BODY_TOO_LARGE'
          ? 'RESPONSE_TOO_LARGE'
          : 'RESPONSE_READ_FAILED'
      );
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new FigshareApiError(response.status, 'RESPONSE_INVALID');
    }
  }

  async listMyArticles(page = 1, pageSize = 20): Promise<readonly FigshareArticleSummary[]> {
    if (!Number.isInteger(page) || page < 1 || page > 10_000)
      throw new Error('FIGSHARE_PAGE_INVALID');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
      throw new Error('FIGSHARE_PAGE_SIZE_INVALID');
    return this.request<FigshareArticleSummary[]>(
      '/account/articles?page=' + page + '&page_size=' + pageSize
    );
  }

  async getMyArticle(id: number): Promise<FigshareArticleSummary> {
    return this.request<FigshareArticleSummary>('/account/articles/' + validateArticleId(id));
  }

  /** Creates a private draft only. This method never uploads files or publishes. */
  async createDraft(input: FigshareDraftInput): Promise<FigshareArticleSummary> {
    const body = validateDraft(input);
    return this.request<FigshareArticleSummary>('/account/articles', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
}

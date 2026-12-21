import { describe, expect, it, vi } from 'vitest';
import { FigshareApiError, FigshareClient } from '../src/figshare/client';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('FigshareClient', () => {
  it('does not claim configuration when the token is absent', async () => {
    const client = new FigshareClient({ token: '', fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(client.isConfigured()).toBe(false);
    await expect(client.listMyArticles()).rejects.toThrow('FIGSHARE_TOKEN_NOT_CONFIGURED');
  });

  it('uses the Figshare token scheme and bounded account pagination', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      jsonResponse([{ id: 12, title: 'TAMV research dataset' }])
    );
    const client = new FigshareClient({
      token: 'figshare-test-token-123456',
      fetchImpl: fetchImpl as typeof fetch,
    });
    const articles = await client.listMyArticles(2, 10);
    expect(articles).toHaveLength(1);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      'https://api.figshare.com/v2/account/articles?page=2&page_size=10'
    );
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(
      'token figshare-test-token-123456'
    );
  });

  it('creates drafts only through the account API and validates input', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ id: 42, title: 'TAMV corpus release' }, 201)
    );
    const client = new FigshareClient({
      token: 'figshare-test-token-123456',
      fetchImpl: fetchImpl as typeof fetch,
    });
    const draft = await client.createDraft({
      title: 'TAMV corpus release',
      description: 'A curated research corpus release for review.',
      tags: ['TAMV', 'research'],
    });
    expect(draft.id).toBe(42);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      'https://api.figshare.com/v2/account/articles'
    );
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe('POST');
    await expect(client.createDraft({ title: 'x', description: 'short' })).rejects.toThrow(
      'FIGSHARE_TITLE_INVALID'
    );
  });

  it('does not leak upstream response bodies in API errors', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('secret-bearing upstream body', { status: 401 })
    );
    const client = new FigshareClient({
      token: 'figshare-test-token-123456',
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(client.listMyArticles()).rejects.toMatchObject({
      status: 401,
      code: 'AUTHORIZATION_FAILED',
    } satisfies Partial<FigshareApiError>);
  });

  it('rejects non-HTTPS base URLs before making requests', async () => {
    const client = new FigshareClient({
      token: 'figshare-test-token-123456',
      baseUrl: 'http://localhost:3000',
    });
    await expect(client.listMyArticles()).rejects.toThrow('FIGSHARE_BASE_URL_UNSAFE');
  });

  it('bounds response size and rejects malformed JSON with stable errors', async () => {
    const oversized = new FigshareClient({
      token: 'figshare-test-token-123456',
      fetchImpl: (async () =>
        new Response('x'.repeat(600 * 1024), { status: 200 })) as typeof fetch,
    });
    await expect(oversized.listMyArticles()).rejects.toMatchObject({
      status: 200,
      code: 'RESPONSE_TOO_LARGE',
    });

    const malformed = new FigshareClient({
      token: 'figshare-test-token-123456',
      fetchImpl: (async () => new Response('{not-json', { status: 200 })) as typeof fetch,
    });
    await expect(malformed.listMyArticles()).rejects.toMatchObject({
      status: 200,
      code: 'RESPONSE_INVALID',
    });
  });
});

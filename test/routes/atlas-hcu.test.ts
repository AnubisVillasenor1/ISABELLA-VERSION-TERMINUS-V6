import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application, Request, Response } from 'express';
import type { AppDatabase } from '../../src/database/app-db';
import type {
  AtlasHcuEdge,
  AtlasHcuEdgeInput,
  AtlasHcuNode,
  AtlasHcuNodeInput,
  AtlasHcuStore,
} from '../../src/atlas/hcu-store';
import { FixedWindowRateLimiter } from '../../src/security/rate-limit';

vi.mock('../../src/routes/guest-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/routes/guest-session')>();
  return { ...actual, resolveGuestOwner: vi.fn() };
});

import { resolveGuestOwner } from '../../src/routes/guest-session';
import { registerAtlasHcuRoutes } from '../../src/routes/atlas-hcu';

const OWNER = 'a'.repeat(64);
const DATABASE = {} as AppDatabase;

type Handler = (req: Request, res: Response) => unknown;

interface Captured {
  status?: number;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
}

function createMemoryStore() {
  const nodes = new Map<string, AtlasHcuNode>();
  const edges = new Map<string, AtlasHcuEdge>();
  const ownersSeen: string[] = [];
  const store: AtlasHcuStore = {
    async list(ownerKeyHash) {
      ownersSeen.push(ownerKeyHash);
      return { nodes: [...nodes.values()], edges: [...edges.values()] };
    },
    async createNode(ownerKeyHash, input: AtlasHcuNodeInput) {
      ownersSeen.push(ownerKeyHash);
      const node: AtlasHcuNode = { id: randomUUID(), ...input };
      nodes.set(node.id, node);
      return node;
    },
    async updateNode(ownerKeyHash, id, input) {
      ownersSeen.push(ownerKeyHash);
      if (!nodes.has(id)) return null;
      const node: AtlasHcuNode = { id, ...input };
      nodes.set(id, node);
      return node;
    },
    async deleteNode(ownerKeyHash, id) {
      ownersSeen.push(ownerKeyHash);
      if (!nodes.delete(id)) return false;
      for (const [edgeId, edge] of edges) {
        if (edge.sourceNodeId === id || edge.targetNodeId === id) edges.delete(edgeId);
      }
      return true;
    },
    async createEdge(ownerKeyHash, input: AtlasHcuEdgeInput) {
      ownersSeen.push(ownerKeyHash);
      const edge: AtlasHcuEdge = { id: randomUUID(), ...input };
      edges.set(edge.id, edge);
      return edge;
    },
    async updateEdge(ownerKeyHash, id, input) {
      ownersSeen.push(ownerKeyHash);
      if (!edges.has(id)) return null;
      const edge: AtlasHcuEdge = { id, ...input };
      edges.set(id, edge);
      return edge;
    },
    async deleteEdge(ownerKeyHash, id) {
      ownersSeen.push(ownerKeyHash);
      return edges.delete(id);
    },
  };
  return { store, nodes, edges, ownersSeen };
}

function harness(
  options: {
    store?: AtlasHcuStore | null;
    database?: AppDatabase | null;
    limiter?: FixedWindowRateLimiter;
  } = {}
) {
  const handlers = new Map<string, Handler>();
  const app = {
    get: (path: string, handler: Handler) => handlers.set(`GET ${path}`, handler),
    post: (path: string, handler: Handler) => handlers.set(`POST ${path}`, handler),
    patch: (path: string, handler: Handler) => handlers.set(`PATCH ${path}`, handler),
    delete: (path: string, handler: Handler) => handlers.set(`DELETE ${path}`, handler),
  } as unknown as Application;
  registerAtlasHcuRoutes(
    app,
    options.store === undefined ? createMemoryStore().store : options.store,
    options.database === undefined ? DATABASE : options.database,
    options.limiter
  );
  return handlers;
}

function response(captured: Captured): Response {
  return {
    setHeader(name: string, value: string) {
      captured.headers = { ...(captured.headers ?? {}), [name]: value };
      return this;
    },
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      captured.body = body;
      return this;
    },
  } as unknown as Response;
}

async function call(
  handlers: Map<string, Handler>,
  key: string,
  input: {
    params?: Record<string, string>;
    body?: unknown;
    origin?: string;
    host?: string;
    ip?: string;
  } = {}
): Promise<Captured> {
  const handler = handlers.get(key);
  if (!handler) throw new Error(`handler not registered: ${key}`);
  const headers: Record<string, string> = {};
  if (input.origin) headers.origin = input.origin;
  headers.host = input.host ?? 'isabella.example';
  const captured: Captured = {};
  await handler(
    {
      headers,
      ip: input.ip ?? '203.0.113.10',
      params: input.params ?? {},
      body: input.body,
      get: (name: string) => headers[name.toLowerCase()],
    } as unknown as Request,
    response(captured)
  );
  return captured;
}

function nodeBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Territorio',
    domain: 'Hidalgo',
    influence: 0.8,
    risk: 0.35,
    evidence: 0.2,
    ...overrides,
  };
}

function edgeBody(
  sourceNodeId: string,
  targetNodeId: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    sourceNodeId,
    targetNodeId,
    effectSign: 1,
    strength: 0.5,
    lagYears: 1,
    evidenceSource: 'https://example.org/evidence',
    ...overrides,
  };
}

beforeEach(() => {
  vi.mocked(resolveGuestOwner).mockReset();
  vi.mocked(resolveGuestOwner).mockResolvedValue(OWNER);
});

describe('Atlas HCU routes', () => {
  it('registers the complete HCU graph surface', () => {
    const handlers = harness();
    expect([...handlers.keys()].sort()).toEqual([
      'DELETE /api/v1/atlas/hcu/edges/:id',
      'DELETE /api/v1/atlas/hcu/nodes/:id',
      'GET /api/v1/atlas/hcu',
      'PATCH /api/v1/atlas/hcu/edges/:id',
      'PATCH /api/v1/atlas/hcu/nodes/:id',
      'POST /api/v1/atlas/hcu/edges',
      'POST /api/v1/atlas/hcu/nodes',
      'POST /api/v1/atlas/hcu/simulate',
    ]);
  });

  it('fails closed with 503 when the Supabase store or Postgres database is missing', async () => {
    const withoutStore = await call(harness({ store: null }), 'GET /api/v1/atlas/hcu');
    expect(withoutStore.status).toBe(503);
    expect(withoutStore.body?.error).toBe('ATLAS_HCU_PERSISTENCE_UNAVAILABLE');

    const withoutDatabase = await call(harness({ database: null }), 'GET /api/v1/atlas/hcu');
    expect(withoutDatabase.status).toBe(503);
    expect(withoutDatabase.body?.error).toBe('ATLAS_HCU_PERSISTENCE_UNAVAILABLE');
    expect(resolveGuestOwner).not.toHaveBeenCalled();
  });

  it('loads only the owner-scoped graph and marks the response private', async () => {
    const { store, ownersSeen } = createMemoryStore();
    const handlers = harness({ store });
    const created = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', { body: nodeBody() });
    const loaded = await call(handlers, 'GET /api/v1/atlas/hcu');

    expect(created.status).toBe(201);
    expect(loaded.status).toBeUndefined();
    expect(loaded.headers?.['Cache-Control']).toBe('no-store');
    expect(loaded.body?.success).toBe(true);
    expect(Array.isArray(loaded.body?.nodes)).toBe(true);
    expect((loaded.body?.nodes as unknown[]).length).toBe(1);
    expect(ownersSeen.every((owner) => owner === OWNER)).toBe(true);
    expect(resolveGuestOwner).toHaveBeenCalled();
  });

  it('returns ATLAS_HCU_SESSION_UNAVAILABLE when the guest session resolution fails', async () => {
    vi.mocked(resolveGuestOwner).mockRejectedValueOnce(new Error('db offline'));
    const record = await call(harness(), 'GET /api/v1/atlas/hcu');
    expect(record.status).toBe(503);
    expect(record.body?.error).toBe('ATLAS_HCU_SESSION_UNAVAILABLE');
  });

  it('rejects cross-origin writes before validation or persistence', async () => {
    const { store, nodes } = createMemoryStore();
    const handlers = harness({ store });
    const record = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
      body: nodeBody(),
      origin: 'https://evil.example',
      host: 'isabella.example',
    });
    expect(record.status).toBe(403);
    expect(record.body?.error).toBe('CROSS_ORIGIN_REQUEST_BLOCKED');
    expect(nodes.size).toBe(0);
    expect(resolveGuestOwner).not.toHaveBeenCalled();
  });

  it('rate-limits reads per bucket and IP', async () => {
    const handlers = harness({ limiter: new FixedWindowRateLimiter(1, 60_000) });
    const first = await call(handlers, 'GET /api/v1/atlas/hcu');
    expect(first.status).toBeUndefined();
    const second = await call(handlers, 'GET /api/v1/atlas/hcu');
    expect(second.status).toBe(429);
    expect(second.body?.error).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(second.headers?.['Retry-After'])).toBeGreaterThanOrEqual(1);
  });

  it('validates node payloads and supports create, update and delete', async () => {
    const handlers = harness();
    const invalid = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
      body: nodeBody({ influence: 1.5 }),
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body?.error).toBe('ATLAS_HCU_NODE_INVALID');
    const extra = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
      body: { ...nodeBody(), ownerKeyHash: 'b'.repeat(64) },
    });
    expect(extra.status).toBe(400);

    const created = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', { body: nodeBody() });
    const node = created.body?.node as AtlasHcuNode;
    expect(created.status).toBe(201);
    expect(node.id).toMatch(/^[0-9a-f-]{36}$/);

    const updated = await call(handlers, 'PATCH /api/v1/atlas/hcu/nodes/:id', {
      params: { id: node.id },
      body: nodeBody({ name: 'Territorio actualizado', risk: 0.4 }),
    });
    expect(updated.status).toBeUndefined();
    expect((updated.body?.node as AtlasHcuNode).name).toBe('Territorio actualizado');

    const missingUpdate = await call(handlers, 'PATCH /api/v1/atlas/hcu/nodes/:id', {
      params: { id: randomUUID() },
      body: nodeBody(),
    });
    expect(missingUpdate.status).toBe(404);
    expect(missingUpdate.body?.error).toBe('ATLAS_HCU_NODE_NOT_FOUND');

    const invalidPatch = await call(handlers, 'PATCH /api/v1/atlas/hcu/nodes/:id', {
      params: { id: 'not-a-uuid' },
      body: nodeBody(),
    });
    expect(invalidPatch.status).toBe(400);

    const invalidDelete = await call(handlers, 'DELETE /api/v1/atlas/hcu/nodes/:id', {
      params: { id: 'not-a-uuid' },
    });
    expect(invalidDelete.status).toBe(400);
    expect(invalidDelete.body?.error).toBe('ATLAS_HCU_NODE_ID_INVALID');

    const deleted = await call(handlers, 'DELETE /api/v1/atlas/hcu/nodes/:id', {
      params: { id: node.id },
    });
    expect(deleted.status).toBeUndefined();
    expect(deleted.body?.success).toBe(true);

    const missingDelete = await call(handlers, 'DELETE /api/v1/atlas/hcu/nodes/:id', {
      params: { id: node.id },
    });
    expect(missingDelete.status).toBe(404);
  });

  it('validates edges and enforces the known source/target records via the store', async () => {
    const handlers = harness();
    const a = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
      body: nodeBody({ name: 'A' }),
    });
    const b = await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
      body: nodeBody({ name: 'B' }),
    });
    const aId = (a.body?.node as AtlasHcuNode).id;
    const bId = (b.body?.node as AtlasHcuNode).id;
    const unknownId = randomUUID();

    const selfLoop = await call(handlers, 'POST /api/v1/atlas/hcu/edges', {
      body: edgeBody(aId, aId),
    });
    expect(selfLoop.status).toBe(400);
    expect(selfLoop.body?.error).toBe('ATLAS_HCU_EDGE_INVALID');

    const invalidStrength = await call(handlers, 'POST /api/v1/atlas/hcu/edges', {
      body: edgeBody(aId, bId, { strength: 0 }),
    });
    expect(invalidStrength.status).toBe(400);

    const created = await call(handlers, 'POST /api/v1/atlas/hcu/edges', {
      body: edgeBody(aId, bId),
    });
    const edge = created.body?.edge as AtlasHcuEdge;
    expect(created.status).toBe(201);
    expect(edge.sourceNodeId).toBe(aId);

    const updated = await call(handlers, 'PATCH /api/v1/atlas/hcu/edges/:id', {
      params: { id: edge.id },
      body: edgeBody(aId, bId, { effectSign: -1, strength: 0.75, lagYears: 2 }),
    });
    expect(updated.status).toBeUndefined();
    expect((updated.body?.edge as AtlasHcuEdge).effectSign).toBe(-1);

    const missingUpdate = await call(handlers, 'PATCH /api/v1/atlas/hcu/edges/:id', {
      params: { id: unknownId },
      body: edgeBody(aId, bId),
    });
    expect(missingUpdate.status).toBe(404);
    expect(missingUpdate.body?.error).toBe('ATLAS_HCU_EDGE_NOT_FOUND');

    const deleted = await call(handlers, 'DELETE /api/v1/atlas/hcu/edges/:id', {
      params: { id: edge.id },
    });
    expect(deleted.body?.success).toBe(true);
    const missingDelete = await call(handlers, 'DELETE /api/v1/atlas/hcu/edges/:id', {
      params: { id: edge.id },
    });
    expect(missingDelete.status).toBe(404);
  });

  it('simulates cascades over the persisted owner graph and fails closed on bad input', async () => {
    const handlers = harness();
    const source = (
      await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
        body: nodeBody({ name: 'Origen' }),
      })
    ).body?.node as AtlasHcuNode;
    const target = (
      await call(handlers, 'POST /api/v1/atlas/hcu/nodes', {
        body: nodeBody({ name: 'Destino' }),
      })
    ).body?.node as AtlasHcuNode;
    await call(handlers, 'POST /api/v1/atlas/hcu/edges', {
      body: edgeBody(source.id, target.id, { strength: 0.5, lagYears: 1 }),
    });

    const invalid = await call(handlers, 'POST /api/v1/atlas/hcu/simulate', {
      body: { sourceNodeId: 'not-a-uuid', endYear: new Date().getFullYear() + 1 },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body?.error).toBe('ATLAS_HCU_SIMULATION_INVALID');

    const pastYear = await call(handlers, 'POST /api/v1/atlas/hcu/simulate', {
      body: { sourceNodeId: source.id, endYear: new Date().getFullYear() - 1 },
    });
    expect(pastYear.status).toBe(400);

    const missingSource = await call(handlers, 'POST /api/v1/atlas/hcu/simulate', {
      body: { sourceNodeId: randomUUID(), endYear: new Date().getFullYear() + 2 },
    });
    expect(missingSource.status).toBe(404);
    expect(missingSource.body?.error).toBe('ATLAS_HCU_SOURCE_NOT_FOUND');

    const simulated = await call(handlers, 'POST /api/v1/atlas/hcu/simulate', {
      body: { sourceNodeId: source.id, endYear: new Date().getFullYear() + 2 },
    });
    expect(simulated.status).toBeUndefined();
    expect(simulated.body?.success).toBe(true);
    const result = simulated.body?.result as {
      impacts: Array<{ nodeId: string; delta: number }>;
      exploredPaths: number;
    };
    expect(result.exploredPaths).toBeGreaterThanOrEqual(1);
    expect(result.impacts.some((impact) => impact.nodeId === target.id && impact.delta > 0)).toBe(
      true
    );
  });
});

import { describe, expect, it } from 'vitest';
import type { Application, Request, Response } from 'express';
import { InMemoryBookPiLedger } from '../../src/bookpi/ledger';
import type { BookPiEventInput } from '../../src/bookpi/ledger';
import { ConstitutionalGovernanceFabric } from '../../src/governance/constitutional-governance-fabric';
import {
  COMMAND_FABRIC_VERSION,
  registerCommandFabricRoutes,
} from '../../src/routes/command-fabric';
import type { FixedWindowRateLimiter } from '../../src/security/rate-limit';

type Handler = (req: Request, res: Response) => unknown;

interface Captured {
  status?: number;
  body?: Record<string, unknown>;
}

function harness(
  options: { admin?: boolean; allow?: boolean; ledger?: InMemoryBookPiLedger } = {}
) {
  const handlers = new Map<string, Handler>();
  const app = {
    get: (path: string, handler: Handler) => handlers.set(`GET ${path}`, handler),
    post: (path: string, handler: Handler) => handlers.set(`POST ${path}`, handler),
  } as unknown as Application;
  const ledger = options.ledger ?? new InMemoryBookPiLedger();
  const limiterCalls: Array<{ bucket: string; limiter: FixedWindowRateLimiter }> = [];
  const limiter = {} as FixedWindowRateLimiter;
  registerCommandFabricRoutes({
    app,
    ledger,
    governance: new ConstitutionalGovernanceFabric(),
    enforceRateLimit: (_req, res, activeLimiter, bucket) => {
      limiterCalls.push({ bucket, limiter: activeLimiter });
      if (options.allow ?? true) return true;
      res.status(429).json({ success: false, error: 'RATE_LIMIT_EXCEEDED' });
      return false;
    },
    rateLimiter: limiter,
    authorizeAdmin: (_req, res) => {
      if (options.admin ?? false) return true;
      res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
      return false;
    },
  });
  return { handlers, ledger, limiter, limiterCalls };
}

async function call(
  handlers: Map<string, Handler>,
  key: string,
  input: { body?: unknown; query?: Record<string, unknown> } = {}
): Promise<Captured> {
  const handler = handlers.get(key);
  if (!handler) throw new Error(`handler not registered: ${key}`);
  const captured: Captured = {};
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      captured.body = body;
      return this;
    },
  } as unknown as Response;
  await handler(
    { body: input.body, query: input.query ?? {}, headers: {} } as unknown as Request,
    res
  );
  return captured;
}

describe('Command Fabric routes', () => {
  it('registers the full command fabric surface', () => {
    const { handlers } = harness();
    expect([...handlers.keys()].sort()).toEqual([
      'GET /api/v1/command/capabilities',
      'GET /api/v1/command/events',
      'POST /api/v1/command/events',
      'POST /api/v1/command/governance/evaluate',
      'POST /api/v1/command/plan',
    ]);
  });

  it('publishes its capabilities and invariants without authorizing execution', async () => {
    const { handlers } = harness();
    const record = await call(handlers, 'GET /api/v1/command/capabilities');
    expect(record.body).toMatchObject({
      version: COMMAND_FABRIC_VERSION,
      state: 'implemented',
    });
    expect(record.body?.capabilities).toContain('plan');
    expect(record.body?.invariants).toContain('CAPABILITY != AUTHORITY');
  });

  it('creates a non-executing plan, records BookPi evidence and applies the limiter bucket', async () => {
    const { handlers, ledger, limiter, limiterCalls } = harness();
    const invalid = await call(handlers, 'POST /api/v1/command/plan', { body: {} });
    expect(invalid.status).toBe(400);
    expect(invalid.body?.error).toBe('prompt_required');
    expect(ledger.list()).toHaveLength(0);

    const created = await call(handlers, 'POST /api/v1/command/plan', {
      body: { prompt: 'planificar migración', mode: 'async', workspaceId: 'ws-1' },
    });
    expect(created.status).toBe(201);
    const plan = created.body?.plan as Record<string, unknown>;
    expect(plan.workspaceId).toBe('ws-1');
    expect(plan.mode).toBe('async');
    expect(plan.execution).toEqual({
      authorized: false,
      executed: false,
      humanApprovalRequired: true,
    });
    expect((plan.steps as Array<{ status: string }>).at(-1)?.status).toBe('blocked');
    const evidence = created.body?.evidence as Record<string, unknown>;
    expect(evidence.ledger).toBe('bookpi');
    expect(limiterCalls).toHaveLength(2);
    expect(limiterCalls.every((entry) => entry.bucket === 'command-plan')).toBe(true);
    expect(limiterCalls.every((entry) => entry.limiter === limiter)).toBe(true);
    const events = ledger.list();
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('command.plan.created');
    expect(events[0]?.id).toBe(evidence.eventId);
  });

  it('stops the plan before planning or ledger append when rate limited', async () => {
    const { handlers, ledger } = harness({ allow: false });
    const record = await call(handlers, 'POST /api/v1/command/plan', {
      body: { prompt: 'planificar' },
    });
    expect(record.status).toBe(429);
    expect(record.body?.error).toBe('RATE_LIMIT_EXCEEDED');
    expect(ledger.list()).toHaveLength(0);
  });

  it('requires admin authorization and validates governance evaluations', async () => {
    const denied = await call(harness().handlers, 'POST /api/v1/command/governance/evaluate', {
      body: {},
    });
    expect(denied.status).toBe(401);

    const { handlers, ledger } = harness({ admin: true });
    const invalid = await call(handlers, 'POST /api/v1/command/governance/evaluate', {
      body: { actor: 'operator', action: 'deploy', resource: 'prod' },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body?.error).toBe('invalid_governance_input');
    expect(ledger.list()).toHaveLength(0);

    const allow = await call(handlers, 'POST /api/v1/command/governance/evaluate', {
      body: {
        actor: 'operator',
        action: 'read',
        resource: 'docs',
        riskScore: 0.1,
        policyAllowed: true,
        approvalGranted: true,
        evidencePresent: true,
      },
    });
    expect(allow.status).toBe(200);
    expect(allow.body?.success).toBe(true);
    expect((allow.body?.dossier as Record<string, unknown>).decision).toBe('allow');

    const escalate = await call(handlers, 'POST /api/v1/command/governance/evaluate', {
      body: {
        actor: 'operator',
        action: 'deploy',
        resource: 'prod',
        riskScore: 0.9,
        policyAllowed: true,
        approvalGranted: true,
        evidencePresent: true,
      },
    });
    expect(escalate.status).toBe(202);
    expect(escalate.body?.success).toBe(false);
    expect((escalate.body?.dossier as Record<string, unknown>).decision).toBe('escalate');

    const deny = await call(handlers, 'POST /api/v1/command/governance/evaluate', {
      body: {
        actor: 'operator',
        action: 'deploy',
        resource: 'prod',
        riskScore: 0.2,
        policyAllowed: false,
        approvalGranted: true,
        evidencePresent: true,
      },
    });
    expect(deny.status).toBe(403);
    expect(deny.body?.success).toBe(false);
    expect((deny.body?.dossier as Record<string, unknown>).decision).toBe('deny');
    expect(ledger.list().map((event) => event.type)).toEqual([
      'governance.decision',
      'governance.decision',
      'governance.decision',
    ]);
  });

  it('ingests admin events with BookPi evidence and requires admin to read the event stream', async () => {
    const { handlers, ledger } = harness({ admin: true });
    const invalid = await call(handlers, 'POST /api/v1/command/events', {
      body: { type: 'deploy.started', workspaceId: 'ws-1', payload: [] },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body?.error).toBe('invalid_event');

    const accepted = await call(handlers, 'POST /api/v1/command/events', {
      body: { type: 'deploy.started', workspaceId: 'ws-1', payload: { revision: 'abc' } },
    });
    expect(accepted.status).toBe(202);
    expect(accepted.body?.success).toBe(true);
    expect(ledger.list()).toHaveLength(1);

    const listed = await call(handlers, 'GET /api/v1/command/events', { query: { limit: '1' } });
    expect(listed.body?.success).toBe(true);
    expect((listed.body?.events as unknown[]).length).toBe(1);
    expect(listed.body?.total).toBe(1);

    const unauthorised = await call(harness().handlers, 'GET /api/v1/command/events');
    expect(unauthorised.status).toBe(401);
    expect(unauthorised.body?.success).toBe(false);
  });

  it('records command events in a verifiable BookPi chain', async () => {
    const { handlers, ledger } = harness();
    await call(handlers, 'POST /api/v1/command/plan', { body: { prompt: 'uno' } });
    await call(handlers, 'POST /api/v1/command/plan', { body: { prompt: 'dos' } });
    const events = ledger.list();
    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe('command.plan.created');
    const verified = ledger.verify();
    expect(verified.valid).toBe(true);
    expect(verified.blocksValidated).toBe(2);
    const inputs: BookPiEventInput[] = events.map((event) => ({
      id: event.id,
      timestamp: event.timestamp,
      type: event.type,
      methodId: event.methodId,
      principal: event.principal,
      riskTier: event.riskTier,
      status: event.status,
    }));
    expect(inputs.every((input) => input.methodId.includes('COMMAND_FABRIC'))).toBe(true);
  });
});

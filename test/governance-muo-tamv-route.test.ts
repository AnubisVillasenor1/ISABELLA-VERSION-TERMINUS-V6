import { test, expect } from 'vitest';
import assert from 'node:assert/strict';
import type { Application, Request, Response } from 'express';
import { registerMuoTamvRoutes } from '../src/routes/governance-muo-tamv';

type Handler = (req: Request, res: Response) => unknown;
function harness(options: { scopes?: string; evidence?: boolean; safety?: { passed: boolean; timeUpClear: boolean } } = {}) {
  const routes = new Map<string, Handler>();
  const audits: Array<Record<string, unknown>> = [];
  const app = {
    get(path: string, handler: Handler) { routes.set(`GET ${path}`, handler); return this; },
    post(path: string, handler: Handler) { routes.set(`POST ${path}`, handler); return this; },
  };
  const previous = {
    scopes: process.env.MUO_ADMIN_SCOPES,
    licenses: process.env.MUO_ACCEPTED_LICENSES,
    version: process.env.MUO_POLICY_VERSION,
  };
  process.env.MUO_ADMIN_SCOPES = options.scopes ?? 'read,draft';
  process.env.MUO_ACCEPTED_LICENSES = 'CC-BY-4.0';
  process.env.MUO_POLICY_VERSION = '2026.12.16';
  registerMuoTamvRoutes({
    app: app as unknown as Application,
    authorize: (_req, _res, tokenName) => tokenName === 'GENESIS_ADMIN_API_TOKEN',
    resolveEvidence: (ref) => options.evidence === false || ref !== 'bookpi-event-1' ? null : { hash: 'a'.repeat(64) },
    safetyStatus: () => options.safety ?? { passed: true, timeUpClear: true },
    appendAudit: (record) => { audits.push(record as unknown as Record<string, unknown>); },
  });
  async function invoke(body: unknown) {
    const handler = routes.get('POST /api/v1/governance/muo/evaluate');
    if (!handler) throw new Error('MUO evaluate route was not registered');
    const response: { code: number; body: unknown; headers: Record<string, string> } = { code: 200, body: null, headers: {} };
    const res = {
      status(code: number) { response.code = code; return this; },
      json(value: unknown) { response.body = value; return this; },
      setHeader(key: string, value: string) { response.headers[key] = value; return this; },
    };
    await handler({ body } as Request, res as unknown as Response);
    return response;
  }
  function restore() {
    if (previous.scopes === undefined) delete process.env.MUO_ADMIN_SCOPES; else process.env.MUO_ADMIN_SCOPES = previous.scopes;
    if (previous.licenses === undefined) delete process.env.MUO_ACCEPTED_LICENSES; else process.env.MUO_ACCEPTED_LICENSES = previous.licenses;
    if (previous.version === undefined) delete process.env.MUO_POLICY_VERSION; else process.env.MUO_POLICY_VERSION = previous.version;
  }
  return { invoke, audits, restore };
}
const validRequest = {
  federation: 'F1', level: 'L2', sublevel: 'P3', mode: 'online',
  intent: 'scientific_documentation', license: 'CC-BY-4.0',
  requestedAction: 'read', evidenceRefs: ['bookpi-event-1'],
};

test('M.U.O. derives identity, authority, policy, evidence and safety from trusted server dependencies', async () => {
  const h = harness();
  try {
    const response = await h.invoke({
      ...validRequest,
      identity: { authenticated: false, subjectId: 'spoofed' },
      authority: { granted: true, scope: ['deploy'] },
      policy: { accepted: true, policyVersion: 'forged' },
      evidence: { present: true, hashes: ['f'.repeat(64)] },
      safety: { passed: true, timeUpClear: true },
    });
    expect(response.code).toBe(200);
    expect((response.body as { decision: { disposition: string } }).decision.disposition).toBe('ALLOW');
    expect(h.audits.length).toBe(1);
    expect(h.audits[0]?.principal).toBe('service:genesis-admin-api-token');
  } finally { h.restore(); }
});

test('client-supplied scope cannot authorize an action absent from server scope', async () => {
  const h = harness({ scopes: 'read' });
  try {
    const response = await h.invoke({ ...validRequest, requestedAction: 'deploy', authority: { granted: true, scope: ['deploy'] } });
    expect(response.code).toBe(403);
    expect((response.body as { decision: { disposition: string } }).decision.disposition).toBe('REJECT');
  } finally { h.restore(); }
});

test('unknown BookPI evidence fails closed and still records the rejection', async () => {
  const h = harness({ evidence: false });
  try {
    const response = await h.invoke(validRequest);
    assert.equal(response.code, 403);
    assert.equal((response.body as { decision: { disposition: string } }).decision.disposition, 'REJECT');
    assert.equal(h.audits.length, 1);
  } finally { h.restore(); }
});

test('TIME UP uncleared state rejects authorization', async () => {
  const h = harness({ safety: { passed: true, timeUpClear: false } });
  try {
    const response = await h.invoke(validRequest);
    assert.equal(response.code, 403);
  } finally { h.restore(); }
});

test('audit failure prevents a successful authorization response', async () => {
  const app: { get: (_path: string, _handler: Handler) => unknown; post: (_path: string, handler: Handler) => unknown; handler?: Handler } = {
    get(_path: string, _handler: Handler) { return this; },
    post(_path: string, handler: Handler) { this.handler = handler; return this; },
  };
  const old = {
    scopes: process.env.MUO_ADMIN_SCOPES,
    licenses: process.env.MUO_ACCEPTED_LICENSES,
    version: process.env.MUO_POLICY_VERSION,
  };
  process.env.MUO_ADMIN_SCOPES = 'read';
  process.env.MUO_ACCEPTED_LICENSES = 'CC-BY-4.0';
  process.env.MUO_POLICY_VERSION = '2026.12.16';
  try {
    registerMuoTamvRoutes({
      app: app as unknown as Application,
      authorize: () => true,
      resolveEvidence: () => ({ hash: 'a'.repeat(64) }),
      safetyStatus: () => ({ passed: true, timeUpClear: true }),
      appendAudit: () => { throw new Error('ledger unavailable'); },
    });
    const response: { code: number; body: unknown } = { code: 200, body: null };
    const res = {
      status(code: number) { response.code = code; return this; },
      json(value: unknown) { response.body = value; return this; },
      setHeader() { return this; },
    };
    await app.handler!({ body: validRequest } as Request, res as unknown as Response);
    expect(response.code).toBe(503);
    expect((response.body as { decision: string }).decision).toBe('REJECT');
  } finally {
    if (old.scopes === undefined) delete process.env.MUO_ADMIN_SCOPES; else process.env.MUO_ADMIN_SCOPES = old.scopes;
    if (old.licenses === undefined) delete process.env.MUO_ACCEPTED_LICENSES; else process.env.MUO_ACCEPTED_LICENSES = old.licenses;
    if (old.version === undefined) delete process.env.MUO_POLICY_VERSION; else process.env.MUO_POLICY_VERSION = old.version;
  }
});

import type { Application, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { evaluateMuoTamv, type MuoContext } from '../governance/muo-tamv';

type Authorize = (req: Request, res: Response, tokenName: string) => boolean;
type AuditSink = (record: {
  id: string;
  timestamp: string;
  type: 'MUO_TAMV_DECISION';
  methodId: string;
  principal: string;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  status: 'ALLOW' | 'REJECT';
  digest: string;
}) => void;

const ACTIONS = new Set(['read', 'draft', 'mutate', 'publish', 'financial_settlement', 'learn', 'deploy']);
const LICENSES = new Set(['CC-BY-4.0', 'Apache-2.0', 'AGPL-3.0', 'TAMV-PRIVATE', 'HYBRID']);
const INTENTS = new Set(['technical_analysis', 'speculative_generation', 'scientific_documentation', 'commercial_flow', 'creative_work', 'territorial_service', 'training']);

function parseContext(value: unknown): MuoContext | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const b = value as Record<string, any>;
  if (typeof b.federation !== 'string' || typeof b.level !== 'string' || typeof b.sublevel !== 'string') return null;
  if (!['online', 'island'].includes(b.mode) || !INTENTS.has(b.intent) || !ACTIONS.has(b.requestedAction)) return null;
  if (!b.identity || typeof b.identity.authenticated !== 'boolean' || typeof b.identity.subjectId !== 'string') return null;
  if (!b.authority || typeof b.authority.granted !== 'boolean' || !Array.isArray(b.authority.scope) || !b.authority.scope.every((x: unknown) => typeof x === 'string')) return null;
  if (!b.policy || typeof b.policy.accepted !== 'boolean' || !LICENSES.has(b.policy.license) || typeof b.policy.policyVersion !== 'string') return null;
  if (!b.evidence || typeof b.evidence.present !== 'boolean' || !Array.isArray(b.evidence.refs) || !b.evidence.refs.every((x: unknown) => typeof x === 'string') || !Array.isArray(b.evidence.hashes) || !b.evidence.hashes.every((x: unknown) => typeof x === 'string')) return null;
  if (!b.safety || typeof b.safety.passed !== 'boolean' || typeof b.safety.timeUpClear !== 'boolean') return null;
  return b as MuoContext;
}

export function registerMuoTamvRoutes(deps: {
  app: Application;
  authorize: Authorize;
  appendAudit: AuditSink;
}): void {
  deps.app.get('/api/v1/governance/muo/status', (_req, res) => {
    res.json({
      success: true,
      protocol: 'M.U.O.-TAMV',
      version: '1.0.0',
      mode: 'enforcement',
      phases: ['route', 'authorize', 'classify', 'orchestrate', 'audit', 'promote'],
      actionExecution: 'not delegated by this endpoint',
      invariants: ['CAPABILITY != AUTHORITY', 'EXECUTION != EVIDENCE', 'LEARNING != PRODUCTION'],
    });
  });

  deps.app.post('/api/v1/governance/muo/evaluate', (req, res) => {
    if (!deps.authorize(req, res, 'GENESIS_ADMIN_API_TOKEN')) return;
    const context = parseContext(req.body);
    if (!context) {
      res.status(400).json({ success: false, error: 'MUO_INVALID_CONTEXT', decision: 'REJECT' });
      return;
    }
    try {
      const decision = evaluateMuoTamv(context);
      const timestamp = new Date().toISOString();
      const digest = createHash('sha256').update(JSON.stringify({ timestamp, context, decision })).digest('hex');
      const record = {
        id: `muo-${digest.slice(0, 24)}`,
        timestamp,
        type: 'MUO_TAMV_DECISION' as const,
        methodId: 'N.IDENTITY.E03_GOVERNANCE.muo_tamv.evaluate.v1.0.0.HIGH.INSTITUTIONAL',
        principal: context.identity.subjectId,
        riskTier: context.requestedAction === 'financial_settlement' || context.requestedAction === 'deploy' ? 'HIGH' as const : context.requestedAction === 'publish' || context.requestedAction === 'mutate' || context.requestedAction === 'learn' ? 'MEDIUM' as const : 'LOW' as const,
        status: decision.disposition,
        digest,
      };
      // BookPI append is part of the request path: if evidence cannot be recorded, do not report success.
      deps.appendAudit(record);
      res.status(decision.allowed ? 200 : 403).json({ success: decision.allowed, decision, audit: { id: record.id, digest, timestamp } });
    } catch (error) {
      console.error('[MUO-TAMV] Decision/audit failed', error instanceof Error ? error.message : 'unknown');
      res.status(503).json({ success: false, error: 'MUO_AUDIT_UNAVAILABLE', decision: 'REJECT' });
    }
  });
}

import type { Application, Request, Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { evaluateMuoTamv, type MuoContext } from '../governance/muo-tamv';

type Authorize = (req: Request, res: Response, tokenName: string) => boolean;
type AuditRecord = {
  id: string;
  timestamp: string;
  type: 'MUO_TAMV_DECISION';
  methodId: string;
  principal: string;
  riskTier: 'LOW' | 'MEDIUM' | 'HIGH';
  status: 'ALLOW' | 'REJECT';
  digest: string;
};
type EvidenceRecord = { hash: string } | null;

const ACTIONS = new Set([
  'read',
  'draft',
  'mutate',
  'publish',
  'financial_settlement',
  'learn',
  'deploy',
]);
const LICENSES = new Set(['CC-BY-4.0', 'Apache-2.0', 'AGPL-3.0', 'TAMV-PRIVATE', 'HYBRID']);
const INTENTS = new Set([
  'technical_analysis',
  'speculative_generation',
  'scientific_documentation',
  'commercial_flow',
  'creative_work',
  'territorial_service',
  'training',
]);
const FEDERATIONS = new Set(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7']);
const LEVELS = new Set(['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10']);
const SUBLEVELS = new Set(['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10']);

type MuoRequest = {
  federation: MuoContext['federation'];
  level: MuoContext['level'];
  sublevel: MuoContext['sublevel'];
  mode: MuoContext['mode'];
  intent: MuoContext['intent'];
  license: MuoContext['policy']['license'];
  requestedAction: MuoContext['requestedAction'];
  evidenceRefs: string[];
};

function parseRequest(value: unknown): MuoRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const b = value as Record<string, unknown>;
  if (typeof b.federation !== 'string' || !FEDERATIONS.has(b.federation)) return null;
  if (typeof b.level !== 'string' || !LEVELS.has(b.level)) return null;
  if (typeof b.sublevel !== 'string' || !SUBLEVELS.has(b.sublevel)) return null;
  if (b.mode !== 'online' && b.mode !== 'island') return null;
  if (typeof b.intent !== 'string' || !INTENTS.has(b.intent)) return null;
  if (typeof b.license !== 'string' || !LICENSES.has(b.license)) return null;
  if (typeof b.requestedAction !== 'string' || !ACTIONS.has(b.requestedAction)) return null;
  if (
    !Array.isArray(b.evidenceRefs) ||
    b.evidenceRefs.length > 100 ||
    !b.evidenceRefs.every((v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 200)
  )
    return null;
  return {
    federation: b.federation as MuoRequest['federation'],
    level: b.level as MuoRequest['level'],
    sublevel: b.sublevel as MuoRequest['sublevel'],
    mode: b.mode,
    intent: b.intent as MuoRequest['intent'],
    license: b.license as MuoRequest['license'],
    requestedAction: b.requestedAction as MuoRequest['requestedAction'],
    evidenceRefs: [...new Set(b.evidenceRefs as string[])],
  };
}

function csvSet(value: string | undefined): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  );
}

export function registerMuoTamvRoutes(deps: {
  app: Application;
  authorize: Authorize;
  appendAudit: (record: AuditRecord) => void | Promise<void>;
  resolveEvidence: (ref: string) => EvidenceRecord | Promise<EvidenceRecord>;
  safetyStatus: () => { passed: boolean; timeUpClear: boolean };
}): void {
  deps.app.get('/api/v1/governance/muo/status', (req, res) => {
    if (!deps.authorize(req, res, 'GENESIS_ADMIN_API_TOKEN')) return;
    const scopes = [...csvSet(process.env.MUO_ADMIN_SCOPES)];
    const acceptedLicenses = [...csvSet(process.env.MUO_ACCEPTED_LICENSES)].filter((license) =>
      LICENSES.has(license)
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: true,
      protocol: 'M.U.O.-TAMV',
      version: '1.1.0',
      mode: 'server-derived-authorization',
      configured:
        Boolean(process.env.MUO_POLICY_VERSION?.trim()) &&
        scopes.length > 0 &&
        acceptedLicenses.length > 0,
      safety: deps.safetyStatus(),
      configuredActions: scopes,
      acceptedLicenses,
      phases: ['route', 'authorize', 'classify', 'orchestrate', 'audit', 'promote'],
      actionExecution: 'separate registered executor required; this endpoint only adjudicates',
      invariants: ['CAPABILITY != AUTHORITY', 'EXECUTION != EVIDENCE', 'LEARNING != PRODUCTION'],
    });
  });

  deps.app.post('/api/v1/governance/muo/evaluate', async (req, res) => {
    if (!deps.authorize(req, res, 'GENESIS_ADMIN_API_TOKEN')) return;
    const request = parseRequest(req.body);
    if (!request) {
      res.status(400).json({ success: false, error: 'MUO_INVALID_REQUEST', decision: 'REJECT' });
      return;
    }

    try {
      // These authority signals are derived from server configuration and trusted services.
      // Never accept identity, scopes, policy acceptance, safety flags, or evidence hashes from request JSON.
      const scopes = csvSet(process.env.MUO_ADMIN_SCOPES);
      const acceptedLicenses = csvSet(process.env.MUO_ACCEPTED_LICENSES);
      const policyVersion = process.env.MUO_POLICY_VERSION?.trim() ?? '';
      const safety = deps.safetyStatus();
      const evidence = await Promise.all(
        request.evidenceRefs.map(async (ref) => ({ ref, record: await deps.resolveEvidence(ref) }))
      );
      const verifiedEvidence = evidence.filter((entry) => entry.record !== null);
      const context: MuoContext = {
        federation: request.federation,
        level: request.level,
        sublevel: request.sublevel,
        mode: request.mode,
        intent: request.intent,
        identity: { authenticated: true, subjectId: 'service:genesis-admin-api-token' },
        authority: { granted: scopes.has(request.requestedAction), scope: [...scopes] },
        policy: {
          accepted: Boolean(policyVersion) && acceptedLicenses.has(request.license),
          license: request.license,
          policyVersion,
        },
        evidence: {
          present:
            request.evidenceRefs.length > 0 &&
            verifiedEvidence.length === request.evidenceRefs.length,
          refs: verifiedEvidence.map((entry) => entry.ref),
          hashes: verifiedEvidence.map((entry) => entry.record!.hash),
        },
        safety,
        requestedAction: request.requestedAction,
      };
      const decision = evaluateMuoTamv(context);
      const timestamp = new Date().toISOString();
      const digest = createHash('sha256')
        .update(
          JSON.stringify({
            timestamp,
            context,
            decision,
            evidenceRefs: request.evidenceRefs,
          })
        )
        .digest('hex');
      const record: AuditRecord = {
        id: `muo-${randomUUID()}`,
        timestamp,
        type: 'MUO_TAMV_DECISION',
        methodId: 'N.IDENTITY.E03_GOVERNANCE.muo_tamv.evaluate.v1.1.0.HIGH.INSTITUTIONAL',
        principal: context.identity.subjectId!,
        riskTier:
          request.requestedAction === 'financial_settlement' || request.requestedAction === 'deploy'
            ? 'HIGH'
            : request.requestedAction === 'publish' ||
                request.requestedAction === 'mutate' ||
                request.requestedAction === 'learn'
              ? 'MEDIUM'
              : 'LOW',
        status: decision.disposition,
        digest,
      };
      // Audit persistence is mandatory; never return an adjudication if BookPI cannot append it.
      await deps.appendAudit(record);
      res.setHeader('Cache-Control', 'no-store');
      res.status(decision.allowed ? 200 : 403).json({
        success: decision.allowed,
        decision,
        audit: { id: record.id, digest, timestamp },
      });
    } catch (error) {
      console.error(
        '[MUO-TAMV] Decision/audit failed',
        error instanceof Error ? error.message : 'unknown'
      );
      res.status(503).json({ success: false, error: 'MUO_AUDIT_UNAVAILABLE', decision: 'REJECT' });
    }
  });
}

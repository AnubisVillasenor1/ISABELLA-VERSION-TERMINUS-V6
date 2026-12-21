import { BoundedBodyError, readBoundedText } from '../http/bounded-response';

export interface MSRNodeInfo {
  chain: string;
  network: string;
  version: string;
  seq: number;
  head: string;
  params: Record<string, unknown>;
  fenix_cell: string;
  infra_cell: string;
}
export interface MSRSignedTransaction {
  body: {
    chain: string;
    type: string;
    actor: string;
    nonce: number;
    expires: number;
    payload: Record<string, unknown>;
  };
  signatures: Array<Record<string, string>>;
}
export interface MSRSubmitResult {
  seq: number;
  tx_hash: string;
  entry_hash: string;
  status: 'APPROVED';
}
export interface MSRBalance {
  cell_id: string;
  balance_tc: number;
  frozen: boolean;
}

export class TamvMsrConnectorError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'TamvMsrConnectorError';
  }
}
const HASH_RE = /^[a-f0-9]{64}$/u;
const MAX_RESPONSE_BYTES = 1_048_576;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function baseOrigin(env: Readonly<Record<string, string | undefined>>): {
  origin: string;
  chain: string;
} {
  const raw = env.TAMV_MSR_NODE_URL;
  const chain = env.TAMV_MSR_CHAIN;
  if (!raw || !chain || !HASH_RE.test(chain))
    throw new TamvMsrConnectorError(
      'TAMV_MSR_NOT_CONFIGURED',
      'MSR node URL or trusted chain pin is missing.'
    );
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TamvMsrConnectorError('TAMV_MSR_URL_INVALID', 'MSR node URL is invalid.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '')
  ) {
    throw new TamvMsrConnectorError(
      'TAMV_MSR_URL_INVALID',
      'MSR must use an HTTPS origin without credentials, path, query, or fragment; HTTP is allowed only on loopback.'
    );
  }
  return { origin: url.origin, chain };
}

export class TamvMsrNodeClient {
  constructor(
    private readonly env: Readonly<Record<string, string | undefined>> = process.env,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 5000
  ) {}

  async getInfo(): Promise<MSRNodeInfo> {
    const data = await this.request('/v3/info');
    if (
      !record(data) ||
      typeof data.chain !== 'string' ||
      typeof data.network !== 'string' ||
      typeof data.version !== 'string' ||
      !Number.isSafeInteger(data.seq) ||
      typeof data.head !== 'string' ||
      !record(data.params) ||
      typeof data.fenix_cell !== 'string' ||
      typeof data.infra_cell !== 'string'
    ) {
      throw new TamvMsrConnectorError(
        'TAMV_MSR_RESPONSE_INVALID',
        'MSR info response violates the contract.'
      );
    }
    this.assertChain(data.chain);
    return data as unknown as MSRNodeInfo;
  }

  async getBalance(cellId: string): Promise<MSRBalance> {
    if (!cellId.trim() || cellId.length > 256)
      throw new TamvMsrConnectorError(
        'TAMV_MSR_REQUEST_INVALID',
        'cellId must contain 1–256 characters.'
      );
    await this.getInfo();
    const data = await this.request(`/v3/msr/balance/${encodeURIComponent(cellId)}`);
    if (
      !record(data) ||
      data.cell_id !== cellId ||
      !Number.isSafeInteger(data.balance_tc) ||
      (data.balance_tc as number) < 0 ||
      typeof data.frozen !== 'boolean'
    ) {
      throw new TamvMsrConnectorError(
        'TAMV_MSR_RESPONSE_INVALID',
        'MSR balance response violates the contract.'
      );
    }
    return data as unknown as MSRBalance;
  }

  async getInclusionProof(entryHash: string): Promise<Record<string, unknown>> {
    if (!HASH_RE.test(entryHash))
      throw new TamvMsrConnectorError(
        'TAMV_MSR_REQUEST_INVALID',
        'entryHash must be a 64-character lowercase hex hash.'
      );
    await this.getInfo();
    const data = await this.request(`/v3/bookpi/verify/${entryHash}`);
    if (
      !record(data) ||
      data.entry_hash !== entryHash ||
      typeof data.master_msr_root !== 'string'
    ) {
      throw new TamvMsrConnectorError(
        'TAMV_MSR_RESPONSE_INVALID',
        'MSR inclusion proof response violates the contract.'
      );
    }
    return data;
  }

  async submitSignedTransaction(tx: MSRSignedTransaction): Promise<MSRSubmitResult> {
    if (!record(tx) || !record(tx.body) || !Array.isArray(tx.signatures))
      throw new TamvMsrConnectorError(
        'TAMV_MSR_REQUEST_INVALID',
        'Transaction envelope must contain body and signatures.'
      );
    this.assertChain(tx.body.chain);
    if (
      typeof tx.body.type !== 'string' ||
      !tx.body.type ||
      typeof tx.body.actor !== 'string' ||
      !tx.body.actor ||
      !Number.isSafeInteger(tx.body.nonce) ||
      !Number.isSafeInteger(tx.body.expires) ||
      !record(tx.body.payload) ||
      tx.signatures.length < 1
    ) {
      throw new TamvMsrConnectorError(
        'TAMV_MSR_REQUEST_INVALID',
        'Transaction envelope is incomplete.'
      );
    }
    await this.getInfo();
    const data = await this.request('/v3/tx', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(tx),
    });
    if (
      !record(data) ||
      data.status !== 'APPROVED' ||
      !Number.isSafeInteger(data.seq) ||
      typeof data.tx_hash !== 'string' ||
      !HASH_RE.test(data.tx_hash) ||
      typeof data.entry_hash !== 'string' ||
      !HASH_RE.test(data.entry_hash)
    ) {
      throw new TamvMsrConnectorError(
        'TAMV_MSR_RESPONSE_INVALID',
        'MSR transaction receipt violates the contract.'
      );
    }
    return data as unknown as MSRSubmitResult;
  }

  private assertChain(chain: unknown): asserts chain is string {
    const configured = this.env.TAMV_MSR_CHAIN;
    if (typeof chain !== 'string' || chain !== configured)
      throw new TamvMsrConnectorError(
        'TAMV_MSR_CHAIN_MISMATCH',
        'MSR node genesis does not match the trusted chain pin.'
      );
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const { origin } = baseOrigin(this.env);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${origin}${path}`, {
        ...init,
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: { accept: 'application/json', ...init.headers },
      });
      if (
        !(response.headers.get('content-type') ?? '').toLowerCase().includes('application/json')
      ) {
        await response.body?.cancel().catch(() => undefined);
        throw new TamvMsrConnectorError(
          'TAMV_MSR_RESPONSE_INVALID',
          'MSR returned a non-JSON response.',
          response.status
        );
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new TamvMsrConnectorError(
          'TAMV_MSR_UPSTREAM_HTTP',
          `MSR returned HTTP ${response.status}.`,
          response.status
        );
      }
      let raw: string;
      try {
        raw = await readBoundedText(response, MAX_RESPONSE_BYTES);
      } catch (error) {
        const tooLarge = error instanceof BoundedBodyError && error.code === 'BODY_TOO_LARGE';
        throw new TamvMsrConnectorError(
          'TAMV_MSR_RESPONSE_INVALID',
          tooLarge ? 'MSR response exceeds 1 MiB.' : 'MSR response could not be read.',
          response.status
        );
      }
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        throw new TamvMsrConnectorError(
          'TAMV_MSR_RESPONSE_INVALID',
          'MSR returned invalid JSON.',
          response.status
        );
      }
    } catch (error) {
      if (error instanceof TamvMsrConnectorError) throw error;
      if (controller.signal.aborted)
        throw new TamvMsrConnectorError('TAMV_MSR_TIMEOUT', 'MSR request timed out.');
      throw new TamvMsrConnectorError(
        'TAMV_MSR_UNAVAILABLE',
        'MSR network, TLS, or redirect failure.'
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

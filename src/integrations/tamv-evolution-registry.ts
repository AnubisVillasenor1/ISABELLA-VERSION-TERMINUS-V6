export interface TamvEvolutionSystem {
  id: string;
  name: string;
  domain: string;
  severity: string;
  status: string;
  scope: string;
  next_action: string;
  blockers: string[];
  evidence: string[];
  [key: string]: unknown;
}

export interface TamvEvolutionRegistry {
  schema_version: "tamv-evolution-registry/v1";
  policy: Record<string, unknown>;
  systems: TamvEvolutionSystem[];
}

export type TamvEvolutionConnectorErrorCode =
  | "TAMV_EVOLUTION_NOT_CONFIGURED"
  | "TAMV_EVOLUTION_URL_INVALID"
  | "TAMV_EVOLUTION_UNAUTHORIZED"
  | "TAMV_EVOLUTION_UPSTREAM_UNAVAILABLE"
  | "TAMV_EVOLUTION_RESPONSE_INVALID";

export class TamvEvolutionConnectorError extends Error {
  constructor(readonly code: TamvEvolutionConnectorErrorCode) {
    super(code);
    this.name = "TamvEvolutionConnectorError";
  }
}

const MAX_RESPONSE_BYTES = 1_000_000;
const REQUEST_TIMEOUT_MS = 5_000;
const REQUIRED_PATH = "/api/v1/governance/evolution";

function resolveEndpoint(raw: string | undefined): URL {
  if (!raw?.trim()) throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_NOT_CONFIGURED");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_URL_INVALID");
  }
  const isLocalHttp =
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  if (
    (url.protocol !== "https:" && !isLocalHttp) ||
    url.username ||
    url.password ||
    url.pathname !== REQUIRED_PATH ||
    url.search ||
    url.hash
  ) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_URL_INVALID");
  }
  return url;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateRegistry(value: unknown): TamvEvolutionRegistry {
  if (!isRecord(value) || value.schema_version !== "tamv-evolution-registry/v1") {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
  }
  if (!isRecord(value.policy) || !Array.isArray(value.systems) || value.systems.length > 1_000) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
  }
  const ids = new Set<string>();
  for (const item of value.systems) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      item.id.trim() === "" ||
      typeof item.name !== "string" ||
      typeof item.domain !== "string" ||
      typeof item.severity !== "string" ||
      typeof item.status !== "string" ||
      typeof item.scope !== "string" ||
      typeof item.next_action !== "string" ||
      !Array.isArray(item.blockers) ||
      !item.blockers.every((entry) => typeof entry === "string") ||
      !Array.isArray(item.evidence) ||
      !item.evidence.every((entry) => typeof entry === "string") ||
      ids.has(item.id)
    ) {
      throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
    }
    ids.add(item.id);
  }
  return value as unknown as TamvEvolutionRegistry;
}

/** Server-side TAMV registry connector. Never pass credentials from a browser request. */
export async function fetchTamvEvolutionRegistry(
  env: Readonly<Record<string, string | undefined>> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ registry: TamvEvolutionRegistry; fetchedAt: string; source: string }> {
  const token = env.TAMV_EVOLUTION_API_TOKEN;
  if (
    typeof token !== "string" ||
    token.length < 32 ||
    !/^[A-Za-z0-9._~+\\/-]+=*$/u.test(token)
  ) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_NOT_CONFIGURED");
  }
  const endpoint = resolveEndpoint(env.TAMV_EVOLUTION_REGISTRY_URL);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_UPSTREAM_UNAVAILABLE");
  }

  if (response.status === 401 || response.status === 403) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_UNAUTHORIZED");
  }
  if (!response.ok) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_UPSTREAM_UNAVAILABLE");
  }

  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
  }

  let raw: string;
  try {
    raw = await response.text();
  } catch {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_RESPONSE_BYTES) {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new TamvEvolutionConnectorError("TAMV_EVOLUTION_RESPONSE_INVALID");
  }

  return {
    registry: validateRegistry(parsed),
    fetchedAt: new Date().toISOString(),
    source: endpoint.origin + endpoint.pathname,
  };
}

import { describe, expect, it, vi } from "vitest";
import {
  fetchTamvEvolutionRegistry,
  TamvEvolutionConnectorError,
} from "../../src/integrations/tamv-evolution-registry";

const TOKEN = "tamv-internal-evolution-token-2026-11-30";
const ENV = {
  TAMV_EVOLUTION_REGISTRY_URL: "https://tamv.example/api/v1/governance/evolution",
  TAMV_EVOLUTION_API_TOKEN: TOKEN,
};
const VALID = {
  schema_version: "tamv-evolution-registry/v1",
  policy: { rule: "SPECIFIED != IMPLEMENTED" },
  systems: [{
    id: "BOOKPI",
    name: "BookPI",
    domain: "integrity",
    severity: "high",
    status: "proposed",
    scope: "Hash integrity",
    next_action: "Run tests",
    blockers: [],
    evidence: [],
  }],
};

function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

describe("TAMV evolution registry connector", () => {
  it("fails closed if token or endpoint configuration is missing", async () => {
    await expect(fetchTamvEvolutionRegistry({})).rejects.toMatchObject({ code: "TAMV_EVOLUTION_NOT_CONFIGURED" });
    await expect(fetchTamvEvolutionRegistry({ ...ENV, TAMV_EVOLUTION_API_TOKEN: "short" })).rejects.toMatchObject({ code: "TAMV_EVOLUTION_NOT_CONFIGURED" });
    await expect(fetchTamvEvolutionRegistry({ ...ENV, TAMV_EVOLUTION_API_TOKEN: "tamv token with spaces that is too long" })).rejects.toMatchObject({ code: "TAMV_EVOLUTION_NOT_CONFIGURED" });
  });

  it("rejects non-HTTPS and wrong-path endpoints", async () => {
    await expect(fetchTamvEvolutionRegistry({ ...ENV, TAMV_EVOLUTION_REGISTRY_URL: "http://tamv.example/api/v1/governance/evolution" })).rejects.toMatchObject({ code: "TAMV_EVOLUTION_URL_INVALID" });
    await expect(fetchTamvEvolutionRegistry({ ...ENV, TAMV_EVOLUTION_REGISTRY_URL: "https://tamv.example/other" })).rejects.toMatchObject({ code: "TAMV_EVOLUTION_URL_INVALID" });
  });

  it("sends server-side bearer auth and validates the response contract", async () => {
    const fetchImpl = vi.fn(async (_url: URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
      expect(init?.redirect).toBe("error");
      expect(init?.cache).toBe("no-store");
      return response(VALID);
    }) as unknown as typeof fetch;
    const result = await fetchTamvEvolutionRegistry(ENV, fetchImpl);
    expect(result.registry.systems[0]?.id).toBe("BOOKPI");
    expect(result.source).toBe(ENV.TAMV_EVOLUTION_REGISTRY_URL);
  });

  it("maps invalid credentials without leaking upstream response bodies", async () => {
    await expect(fetchTamvEvolutionRegistry(ENV, async () => new Response("private upstream body", { status: 401 }))).rejects.toMatchObject({ code: "TAMV_EVOLUTION_UNAUTHORIZED" });
  });

  it("rejects malformed schema and duplicate system IDs", async () => {
    await expect(fetchTamvEvolutionRegistry(ENV, async () => response({ nope: true }))).rejects.toMatchObject({ code: "TAMV_EVOLUTION_RESPONSE_INVALID" });
    await expect(fetchTamvEvolutionRegistry(ENV, async () => response({ ...VALID, systems: [VALID.systems[0], VALID.systems[0]] }))).rejects.toMatchObject({ code: "TAMV_EVOLUTION_RESPONSE_INVALID" });
  });

  it("rejects an oversized upstream payload", async () => {
    const oversized = " ".repeat(1_000_001);
    await expect(fetchTamvEvolutionRegistry(ENV, async () => new Response(oversized))).rejects.toMatchObject({ code: "TAMV_EVOLUTION_RESPONSE_INVALID" });
  });

  it("maps network failures to a stable error code", async () => {
    await expect(fetchTamvEvolutionRegistry(ENV, async () => { throw new Error("secret URL/token must not leak"); })).rejects.toMatchObject({ code: "TAMV_EVOLUTION_UPSTREAM_UNAVAILABLE" });
  });
});

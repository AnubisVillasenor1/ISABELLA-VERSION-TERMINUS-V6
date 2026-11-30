import express from "express";
import { describe, expect, it, vi } from "vitest";
import { registerTamvMsrRoutes } from "../src/routes/tamv-msr-node";
import { FixedWindowRateLimiter } from "../src/security/rate-limit";

const chain = "a".repeat(64);
const ENV = { TAMV_MSR_NODE_URL: "https://msr.example", TAMV_MSR_CHAIN: chain };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const info = { chain, network: "pilot", version: "0.1.0", seq: 0, head: chain, params: {}, fenix_cell: "fenix", infra_cell: "infra" };

describe("Isabella TAMV MSR routes", () => {
  it("requires admin authorization before any upstream request", async () => {
    const app = express(); app.use(express.json());
    const fetchImpl = vi.fn<typeof fetch>();
    registerTamvMsrRoutes({ app, env: ENV, fetchImpl, rateLimiter: new FixedWindowRateLimiter(10, 60000), enforceRateLimit: () => true, authorizeAdmin: (_req, res) => { res.status(401).json({ error: "unauthorized" }); return false; } });
    const server = app.listen(0);
    try {
      const address = server.address(); if (!address || typeof address === "string") throw new Error("no test address");
      const result = await fetch(`http://127.0.0.1:${address.port}/api/v1/integrations/tamv/msr/info`);
      expect(result.status).toBe(401);
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { server.close(); }
  });

  it("returns a chain-pinned info response", async () => {
    const app = express(); app.use(express.json());
    registerTamvMsrRoutes({ app, env: ENV, fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(response(info)), rateLimiter: new FixedWindowRateLimiter(10, 60000), enforceRateLimit: () => true, authorizeAdmin: () => true });
    const server = app.listen(0);
    try {
      const address = server.address(); if (!address || typeof address === "string") throw new Error("no test address");
      const result = await fetch(`http://127.0.0.1:${address.port}/api/v1/integrations/tamv/msr/info`);
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({ success: true, chain, integration: "tamv-msr-node" });
    } finally { server.close(); }
  });

  it("fails closed when the MSR service is not configured", async () => {
    const app = express(); app.use(express.json());
    registerTamvMsrRoutes({ app, env: {}, rateLimiter: new FixedWindowRateLimiter(10, 60000), enforceRateLimit: () => true, authorizeAdmin: () => true, fetchImpl: vi.fn<typeof fetch>() });
    const server = app.listen(0);
    try {
      const address = server.address(); if (!address || typeof address === "string") throw new Error("no test address");
      const result = await fetch(`http://127.0.0.1:${address.port}/api/v1/integrations/tamv/msr/info`);
      expect(result.status).toBe(503);
      expect(await result.json()).toMatchObject({ success: false, error: "TAMV_MSR_NOT_CONFIGURED" });
    } finally { server.close(); }
  });
});


import { TamvMsrNodeClient, TamvMsrConnectorError } from "../src/integrations/tamv-msr-node";

describe("Isabella MSR connector contract", () => {
  it("rejects transaction receipts with malformed hashes", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(info))
      .mockResolvedValueOnce(response({ seq: 1, tx_hash: "bad", entry_hash: "e".repeat(64), status: "APPROVED" }, 201));
    const client = new TamvMsrNodeClient(ENV, fetchImpl);
    await expect(client.submitSignedTransaction({
      body: { chain, type: "create_cell", actor: "did:tamv:test", nonce: 0, expires: 1, payload: {} },
      signatures: [{ ed25519: "sig", mldsa65: "sig" }],
    })).rejects.toMatchObject({ code: "TAMV_MSR_RESPONSE_INVALID" });
  });

  it("rejects malformed inclusion-proof request before network access", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new TamvMsrNodeClient(ENV, fetchImpl);
    await expect(client.getInclusionProof("not-a-hash")).rejects.toBeInstanceOf(TamvMsrConnectorError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

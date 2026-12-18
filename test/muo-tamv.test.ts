import { expect, test } from "vitest";
import { evaluateMuoTamv, type MuoContext } from "../src/governance/muo-tamv.ts";

const valid: MuoContext = {
  federation: "F1",
  level: "L2",
  sublevel: "P3",
  mode: "online",
  intent: "scientific_documentation",
  identity: { authenticated: true, subjectId: "researcher:local" },
  authority: { granted: true, scope: ["read"] },
  policy: { accepted: true, license: "CC-BY-4.0", policyVersion: "1.0" },
  evidence: { present: true, refs: ["doi:10.5281/example"], hashes: ["a".repeat(64)] },
  safety: { passed: true, timeUpClear: true },
  requestedAction: "read",
};

test("valid evidence and scope allows preliminary read", () => {
  expect(evaluateMuoTamv(valid).disposition).toBe("ALLOW");
});

test("missing identity rejects fail-closed", () => {
  expect(
    evaluateMuoTamv({
      ...valid,
      identity: { authenticated: false, subjectId: undefined },
    }).disposition,
  ).toBe("REJECT");
});

test("invalid hash rejects", () => {
  expect(
    evaluateMuoTamv({
      ...valid,
      evidence: { present: true, refs: ["ref"], hashes: ["bad"] },
    }).disposition,
  ).toBe("REJECT");
});

test("island mode rejects external publication", () => {
  expect(
    evaluateMuoTamv({
      ...valid,
      mode: "island",
      requestedAction: "publish",
      authority: { granted: true, scope: ["publish"] },
    }).disposition,
  ).toBe("REJECT");
});

test("publish requires explicit scope", () => {
  expect(evaluateMuoTamv({ ...valid, requestedAction: "publish" }).disposition).toBe("REJECT");
});

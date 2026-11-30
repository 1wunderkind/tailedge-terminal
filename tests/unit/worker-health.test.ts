import { describe, expect, it } from "vitest";
import { assertResearchOnly, healthBody } from "../../apps/worker/src/health.js";

describe("worker health", () => {
  it("refuses live execution and reports research mode", () => {
    expect(() => assertResearchOnly("live")).toThrow(/live execution is disabled/);
    expect(assertResearchOnly("research")).toBeUndefined();
    expect(healthBody("2026-11-30T12:00:00.000Z")).toMatchObject({
      service: "tailedge-worker",
      mode: "research-only",
      liveTrading: false,
      signing: false,
    });
  });
});

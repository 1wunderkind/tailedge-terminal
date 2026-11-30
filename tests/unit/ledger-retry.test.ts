import { describe, expect, it } from "vitest";
import { applyBuy, backoffDelayMs, createLedger, reconcileLedger, settlePosition } from "@tailedge/core";
import { isRetryableStatus, withRetries } from "@tailedge/providers";

describe("ledger", () => {
  it("reconciles cash and ignores a duplicate settlement", () => {
    let state = createLedger(10_000_000n);
    const bought = applyBuy(state, {
      idempotencyKey: "buy-1",
      marketId: "m",
      sharesMicro: 1_000_000n,
      costMicro: 800_000n,
      feeMicro: 0n,
    });
    expect(bought.ok && !bought.duplicate).toBe(true);
    if (!bought.ok || bought.duplicate) return;
    state = bought.state;
    const settled = settlePosition(state, { idempotencyKey: "settle-1", marketId: "m", payoutPerShareMicro: 1_000_000n });
    expect(settled.ok && !settled.duplicate).toBe(true);
    if (!settled.ok || settled.duplicate) return;
    expect(settled.state.cashMicro).toBe(10_200_000n);
    expect(settled.state.realizedPnlMicro).toBe(200_000n);
    expect(reconcileLedger(settled.state)).toEqual({ ok: true, cashMicro: 10_200_000n });
    const duplicate = settlePosition(settled.state, {
      idempotencyKey: "settle-1",
      marketId: "m",
      payoutPerShareMicro: 1_000_000n,
    });
    expect(duplicate).toMatchObject({ ok: true, duplicate: true });
    if (duplicate.ok) expect(duplicate.state.cashMicro).toBe(10_200_000n);
  });
});

describe("retry", () => {
  it("backs off on retryable failures and stops on a client error", async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await withRetries({
      attempts: 3,
      baseMs: 100,
      capMs: 1_000,
      random01: () => 1,
      sleep: async (ms) => {
        delays.push(ms);
      },
      retryOn: (error) => error instanceof Error && error.message === "retry",
      run: async () => {
        calls += 1;
        if (calls < 3) throw new Error("retry");
        return "ok";
      },
    });
    expect(result).toEqual({ ok: true, value: "ok", attempts: 3 });
    expect(delays).toEqual([100, 200]);
    expect(backoffDelayMs(1, 100, 1_000, 0)).toBe(50);
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
  });
});

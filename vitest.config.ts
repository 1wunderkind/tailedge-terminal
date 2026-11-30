import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "packages/*/src/**/*.test.ts"],
    environment: "node",
    // Live network calls are never made from the default test run.
    // scripts/smoke-live.ts is the opt-in live check.
  },
});

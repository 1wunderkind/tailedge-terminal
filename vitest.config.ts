import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@tailedge/shared": new URL("./packages/shared/src/index.ts", import.meta.url).pathname,
      "@tailedge/core": new URL("./packages/core/src/index.ts", import.meta.url).pathname,
      "@tailedge/providers": new URL("./packages/providers/src/index.ts", import.meta.url).pathname,
      "@tailedge/database": new URL("./packages/database/src/index.ts", import.meta.url).pathname,
    },
  },
});

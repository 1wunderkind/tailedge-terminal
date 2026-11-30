import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript sources.
  transpilePackages: ["@tailedge/core", "@tailedge/shared", "@tailedge/providers", "@tailedge/database"],
  // node-postgres must stay a Node dependency (native bindings are optional, dynamic requires).
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  output: "standalone",
  // Trace files from the monorepo root so workspace packages are included in the standalone bundle.
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
};

export default nextConfig;

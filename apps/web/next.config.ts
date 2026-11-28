import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript sources.
  transpilePackages: ["@tailedge/core", "@tailedge/shared", "@tailedge/providers", "@tailedge/database"],
  // node-postgres must stay a Node dependency (native bindings are optional, dynamic requires).
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  output: "standalone",
};

export default nextConfig;

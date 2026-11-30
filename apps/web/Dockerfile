# TailEdge web image. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t tailedge-web .
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/worker/package.json apps/worker/
# Optional build arg EXTRA_CA_PEM_B64: a base64-encoded CA bundle (a public certificate, not a secret) for builds
# behind a TLS-intercepting proxy. Empty by default; not needed on Railway (its builder does not support secret mounts).
ARG EXTRA_CA_PEM_B64=""
RUN if [ -n "$EXTRA_CA_PEM_B64" ]; then echo "$EXTRA_CA_PEM_B64" | base64 -d > /tmp/extra-ca.pem && export NODE_EXTRA_CA_CERTS=/tmp/extra-ca.pem; fi; \
    npm ci --workspace @tailedge/web --include-workspace-root --no-audit --no-fund
RUN npm run build -w @tailedge/web

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]

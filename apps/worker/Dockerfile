# TailEdge worker image. Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t tailedge-worker .
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/
COPY packages/providers/package.json packages/providers/
COPY packages/database/package.json packages/database/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
# Production dependencies of the worker and the workspace packages it uses; no dev tools.
# Optional build arg EXTRA_CA_PEM_B64: a base64-encoded CA bundle (a public certificate, not a secret) for builds
# behind a TLS-intercepting proxy. Empty by default; not needed on Railway (its builder does not support secret mounts).
ARG EXTRA_CA_PEM_B64=""
RUN if [ -n "$EXTRA_CA_PEM_B64" ]; then echo "$EXTRA_CA_PEM_B64" | base64 -d > /tmp/extra-ca.pem && export NODE_EXTRA_CA_CERTS=/tmp/extra-ca.pem; fi; \
    npm ci --omit=dev --workspace @tailedge/worker --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker
COPY db/migrations ./db/migrations
# Demo mode serves this captured Gamma response (no network); live mode never reads it.
COPY tests/fixtures/polymarket/raw/gamma_markets_keyset_open.json ./tests/fixtures/polymarket/raw/
USER node
EXPOSE 8081
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:'+(process.env.HEALTH_PORT||8081)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--experimental-strip-types", "--no-warnings", "apps/worker/src/main.ts"]

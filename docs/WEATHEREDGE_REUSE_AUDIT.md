# Reuse audit
Reference https://github.com/1wunderkind/weatheredge . Prior inspection: packages/providers/src/polymarket/{gamma,clob,mapper}.ts, packages/core/src/{vwap,paper}.ts, apps/web/src/server/runtime.ts, docs/ARCHITECTURE.md. Adapt REST/WS, VWAP, lifecycle, health, SQL and sidebar. Replace weather-specific parser and probability model. Retain warm-up plus coverage gate; reject missing source timestamps rather than substituting now. Stop simulated transactions on DB failure. Extend historical retention. Copy independently, never modify source project.

## Status (2026-11-28)
The Sprint 01 session could **not** read the WeatherEdge repository, so no code was copied. TailEdge's adapters and core
were written fresh against the live Polymarket contracts. Any WeatherEdge code reused later must be checked for
**Data API v1** usage (retired 2026-11-02) and for book-timestamp freshness logic: the CLOB book timestamp is a
last-change time, so gating on its age blocks quiet markets. WeatherEdge Railway topology (inspected read-only):
one app service from `main` plus Postgres 18, region europe-west4.

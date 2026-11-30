# Grok engineering instructions

These instructions govern Grok's work on TailEdge Terminal. The approved baseline is the Markdown already in this repository. `docs/GROK_MASTER_MANDATE.md` is the Sprint 01 assignment and must stay byte-for-byte identical to the mandate that was issued.

## Mode

Research, analytics, and paper trading only.

- Do not submit real orders or call authenticated trading endpoints.
- Do not sign wallets, store private keys, or add execution credentials.
- Do not enable paid AI, paid market data, or X APIs without a separate approval.
- The GitHub repository stays public unless the owner changes it.
- Infrastructure spend is authorized up to USD 35 per month. Stop at that cap. Paid AI, paid market data, and X APIs still need a separate approval.
- Do not bypass geographic restrictions or platform rules.
- Do not commit secrets. `.env` stays untracked. `.env.example` contains names only.

Missing data stays missing. Do not replace an absent source timestamp with the current clock. Do not replace an absent price, size, volume, or fee with zero. Do not emit a qualified research signal from a stale book, an ambiguous market, an unknown fee, or a forecast that has no evidence.

## Branches

- Implement on `grok/sprint-01` until the project owner approves integration.
- Do not commit to `main`.
- Do not commit to `claude/sprint-01-foundation`, `claude/sprint-02-ingestion`, or any other agent's branch.
- Do not force-push or rewrite history.
- WeatherEdge and CryptoEdge are read-only references. Do not push, open pull requests, copy secrets, or share databases.

## Build and test

Node.js 22, TypeScript strict, npm workspaces, Zod at the provider boundary, Vitest.

Before a milestone is treated as done, run and record:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Report pass, fail, and skip counts from the commands that actually ran. A test that was not executed is not a pass.

Pure calculations live in `@tailedge/core`. HTTP and WebSocket parsing live in `@tailedge/providers`. PostgreSQL changes go through `db/migrations`.

## Approval required

Ask the project owner before merging, deploying, provisioning, buying data, turning on paid models, deleting stored research data, or changing another project.

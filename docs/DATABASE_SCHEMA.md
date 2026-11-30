# Schema proposal
Events, markets, outcome_tokens, market_snapshots, book_snapshots, book_levels, price_history, resolution_rules (versioned), market_outcomes, resolution_audit, forecasts, forecast_evidence, base_rates, model_versions, signals, blocked_signals, risk_clusters, market_clusters, paper_portfolios, paper_orders, paper_fills, paper_ledger, equity_snapshots, jobs, system_health, audit_log, settings, alerts. Later wallets, wallet_transactions, wallet_positions, backtest_runs/results. Use condition/token IDs, foreign keys, UTC event/source/ingest timestamps, immutable ledger, decimal money, idempotency keys, indexes and migration history. Retain metadata, forecasts, outcomes and ledger permanently; detailed books 90 days initially, archive research books; logs 30 days. Measure storage before enforcing retention.

## Implemented (2026-11-28)
`db/migrations/0001_foundation.sql`: events, markets, market_events, outcome_tokens, market_rejections, market_snapshots,
price_history, book_snapshots, book_levels, resolution_rules (append-only versions), market_clarifications, market_outcomes,
resolution_audit (append-only), blocked_signals, settings (versioned), jobs (leases), worker_heartbeats, system_health, audit_log
(append-only), schema_migrations. `0002_fractional_outcomes.sql`: `FRACTIONAL` outcomes and a consistency-checked `no_payout`.
Behavioural tests: `db/tests/*.sql` via `scripts/test-db.sh` (PostgreSQL 16; Railway's template is 18, so add it to CI).
Still proposed: forecasting, signals, risk, paper ledger, wallet and backtest tables, plus alerts.
`book_snapshots.source_ts` stores the provider's **last-change** time; `received_at` is the confirmation time.

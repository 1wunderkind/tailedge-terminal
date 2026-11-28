# Acceptance gates
Unit tests for token mapping, VWAP, fees, EV, Kelly, ledger and settlement. Integration tests for API fixtures, pagination, stale timestamps, reconnect, restart, duplicate prevention, DB failure and migrations. UI tests for filters and blocked reasons. Reconcile cash and NAV; test backup restore. Record data provenance and coverage. Prospective validation >=6 weeks AND sufficient independent resolutions; report calibration, net returns, drawdown, costs and uncertainty. No profitability claims before evidence.

## Status (2026-11-28)
Done: unit tests for token mapping, VWAP, fees, EV, Kelly, split/fractional settlement; integration tests on real API fixtures,
pagination (dedupe, cursor loops), stale and future timestamps, retry behaviour, migrations, idempotent writes, duplicate-job
prevention and concurrent leases. Pending: ledger, reconnect integration tests against a WS adapter, restart and DB-failure tests,
UI tests, backup restore.

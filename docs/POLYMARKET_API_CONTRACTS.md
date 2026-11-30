# API validation plan
Official reference https://docs.polymarket.com/ . Candidate hosts gamma-api.polymarket.com, clob.polymarket.com, data-api.polymarket.com; market WS wss://ws-subscriptions-clob.polymarket.com/ws/market. Existing WeatherEdge adapters are evidence of prior integration, not current contract verification. Test pagination, outcome/token alignment by label, book timestamp units, depth, batch limits, WS snapshots/deltas/reconnect, fee schedule, price history coverage, wallet activity pagination and settlement. Save sanitized fixtures and timestamps. Unknown fields fail closed. No authenticated trading endpoints. Historical price observations are not executable depth. Status: live tests pending.

## Status (2026-11-28): live tests done
Results, endpoint matrix and fixtures: **`docs/PHASE_0_API_VALIDATION.md`** (raw responses in `tests/fixtures/polymarket/raw/`).
Plan items above:
- Pagination: verified (Gamma keyset; 144,804 open markets, 0 duplicates). Label-aligned token mapping: implemented.
- Book timestamp units: epoch-ms string; it means **last change**. Depth and batch limits: verified (`/books` ≤ 500).
- WS snapshots, deltas and reconnect: verified; undocumented **750-asset cap on the initial subscription**.
- Fee schedule: per market from Gamma `feeSchedule`. Price history coverage: from 2023. Wallet pagination: v2 cursors.
- Settlement: YES / NO / 50-50 / fractional payouts observed.
- Material change: **Data API v1 retired 2026-11-02**; all v1-based WeatherEdge code must move to v2.

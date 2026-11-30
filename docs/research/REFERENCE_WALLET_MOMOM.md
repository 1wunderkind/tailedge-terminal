# Reference wallet "momom" — identification and reconciliation

Status: **IDENTIFIED (high confidence); case-study figures REPRODUCED; performance NOT validated as skill.**
Observed 2026-11-28 from public Polymarket endpoints. Evidence: `tests/fixtures/polymarket/raw/*momom*`,
`tests/fixtures/polymarket/derived_momom_activity_all.json`; reproduced by
`tests/integration/wallet-momom-reconciliation.test.ts`.

## Identification
- `GET gamma /public-search?q=momom&search_profiles=true` returns exactly one profile named `momom`:
  proxy wallet **`0x3c8ac6a99d9c7a41860aec2ae7520c7aaa68b45a`**, pseudonym `Massive-Phase`, profile created 2024-06-29.
- Matches the case-study abbreviation `0x3c8a…b45a` at both ends.
- Independent corroboration: `/v2/user-stats` reports **50** traded markets. `/v2/positions` returns **43 closed + 7 open = 50**
  distinct conditions. The bucket figures below match to the dollar.
- Residual risk: a profile name is mutable and self-chosen. The address match, the structural match and the exact
  numeric match together make misidentification very unlikely.

## Reconciliation with the case study
The case-study figures are reproduced **exactly** from `GET /v2/positions?status=CLOSED` when
deployed capital = `avg_price × total_size` per position:

| Bucket (avg No entry) | Profitable | Deployed (USD) | Realized P&L | Return |
|---|---:|---:|---:|---:|
| < 0.90 | 8 / 8 | 490,405 | 62,665 | 12.78% |
| 0.90–0.95 | 13 / 14 | 573,774 | 28,485 | 4.96% |
| ≥ 0.95 | 21 / 21 | 249,697 | 6,948 | 2.78% |
| **Closed total** | **42 / 43** | **1,313,876** | **98,099** | **7.47%** |

Capital-weighted holding period (first entry → last event): **186.0 days** (matches).

Discrepancies and clarifications:
- `/v2/user-stats` `realized_pnl` is **98,997.91**, not 98,099. The difference (~899) is realized P&L on positions that are still open.
- The "USD 6,557 additional rewards" is **`yield_income` = 6,556.61** (collateral yield). Liquidity `reward_income` is only 230.13.
- One closed position is a **Yes** position ("Yahya Sinwar still Hamas leader before September?", +72.73), so "42 of 43 No" is accurate.
- Open book (2026-11-28): 7 No positions, ~USD 586k deployed (avg-price basis), unrealized +61.7k. All of them end
  **2027-01-01** (China/Taiwan invasion, US aliens confirmation, Trump out, China×Japan clash, Greenland, Erdoğan, Taiwan blockade).
  This is a single-deadline cluster with correlated geopolitical exposure.
- Lifetime: 2,385 trades (2,196 No buys, 188 No sells, 1 Yes buy), 38 redemptions; total buys ≈ USD 1.90 M,
  sells ≈ 0.22 M, redemptions ≈ 1.24 M. Fees paid: USD 134.62 (mostly fee-free geopolitics markets).

## The only loss was not an adverse resolution
"Will a nuclear weapon detonate in 2024? — No": average entry 0.914, realized **−11,719.29**. The wallet sold
~14,859 No shares at **0.75 on 2024-11-06** (US election night). The market later resolved **NO**
(`/v2/tokens` `final_price` = 1 for No). The loss came from a **mark-to-market exit during a price gap**,
not from the event occurring. Implications for TailEdge:
1. Tail risk includes forced or discretionary exits during sentiment shocks, not only Yes resolutions.
2. Exit-policy research (mandate §22) must model price gaps and depth during shocks.
3. Thin visible depth at 0.75 would make a mid-shock exit far more expensive at scale.

## Methodological caveats (why these figures are not evidence of skill)
- **Deployed capital is gross per position** (`avg_price × total_size`). It ignores capital recycling, so it is not
  peak capital or NAV. Returns on deployed capital are not account returns.
- **Selection bias:** the wallet was chosen *because* it was successful (survivor/selection bias; mandate §19).
- **Small, correlated sample:** 43 closed positions span far fewer independent risk drivers (many are nested deadlines
  or related geopolitical events). Zero adverse resolutions in ~43 events is consistent with a strategy that is
  short tail risk; it does not estimate the tail.
- Early exits are counted the same way as settlements.
- Deposits and withdrawals were not observed in `/v2/activity` (not requested), so cash-flow accounting is incomplete.

## Next steps (Sprint 02/05)
- Reconstruct the position-level ledger from `/v2/activity` (FIFO) and cross-check `/v2/positions`.
- Map each closed position to its resolution (`/v2/tokens`) and to risk clusters.
- Compute capital-at-risk over time (concurrent exposure) rather than gross deployment.

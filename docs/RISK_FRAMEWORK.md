# Risk framework
Research defaults: $100k paper NAV, individual exposure 2–3% max, correlated cluster 10% max, cash reserve 20–30%, 30–50 positions, conservative fractional Kelly. Configurable, not optimized. Cluster by common causal event, country, actor and maturity; stress simultaneous correlated losses, liquidity shocks and delayed settlement. Use explicit joint scenarios, not normal or independent assumptions. Hard gates: stale/invalid books, ambiguous rules, missing evidence, negative conservative EV, concentration, DB failure. Separate structural and statistical signals. No real money execution.

## Tail risks observed in real data (2026-11-28)
- **Rules-driven 50/50 resolutions**: 13.3% of open Yes/No markets contain a 50/50 clause; in race markets it is the default
  outcome (No 0.82 → 0.50). Hard gate: review required (`RESOLUTION_SPLIT_CLAUSE`).
- **Fractional settlements** (e.g. No paid 0.10 or 0.80). Hard gate on unrecognised payouts; never assume 1/0.
- **Mark-to-market exits during sentiment shocks**: the reference wallet's only loss was a sale at 0.75 on US election night
  of a No position that later won. Exit research must model gaps and depth.
- **Single-deadline clusters**: all 7 of the reference wallet's open positions (~USD 586k) expire 2027-01-01.
- **Data-path risks**: WebSocket snapshots silently missing above 750 assets per initial subscription; unsolicited
  disconnects (see `research/WEBSOCKET_SOAK.md`). Hard gate: no delta without a snapshot; confirmation-based freshness.

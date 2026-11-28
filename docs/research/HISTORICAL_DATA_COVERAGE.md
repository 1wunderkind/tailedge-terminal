# Historical data coverage

Sprint 01 spot checks (2026-11-28) were followed by a systematic scan (Sprint 02 item 7), also on 2026-11-28.
Script: `scripts/research/history-coverage.ts` · Data: `docs/research/data/history-coverage-*.json`.

## Summary
| Data | Coverage | Source | Usable for |
|---|---|---|---|
| Market metadata | From 2020-10-02 (market id 12) | Gamma `/markets` | Universe reconstruction, base rates |
| Resolution outcome | **All 376 normalised markets 2020–2026 resolved** (0 unresolved): 373 Yes/No/50-50 and **3 fractional payouts** | Data v2 `/v2/tokens` (`final_price`) | Outcomes for TE-01 |
| Gamma `outcomePrices` on old markets | `["0","0"]` on 2020 markets | Gamma | **Not** a resolution source |
| Price history | **None for markets ending 2020–2022** (1 of 136 had any). From 2023: 72% of sampled markets; 2024–2026: 100%. Earliest point seen: 2022-11-18 | Data v2 `/v2/prices-history` | Price paths (12 h permanent, 3 h permanent) |
| Individual trades | **Only for markets that closed from about December 2023 on.** 0 of 52 markets that closed Jan–Nov 2023 had any trade; 59 of 59 closing from Dec 2023 did, including trades back to 2022 | Data v2 `/v2/trades` | Volume, trade-through checks |
| Historical order books | **None** (closed books 404; no history endpoint) | — | — |
| Wallet history | Full lifetime for the reference wallet (2024-06-29 →) | Data v2 `/v2/activity`, `/v2/positions` | TE-04 |

## Scan design
- **Strata:** market end-date quarter, 2020Q1–2026Q4 (Gamma has no creation-date filter, and end date is the natural key for resolved markets).
- **Selection per quarter:** closed, Yes/No, lifetime volume ≥ USD 10,000 (the mandate's minimum-volume filter); the first 15 by Gamma id.
  2020 had only 17 qualifying markets in total.
- **Deduplication:** Gamma's `end_date_min` and `end_date_max` are both inclusive, so markets ending exactly on a quarter boundary
  appeared in two quarters. The first run double-counted one market; the reported run deduplicates by market id (376 unique markets).
- **Per market:** label-aligned normalisation; outcome from `/v2/tokens`; No-token `prices-history` at `interval=max` (default 12 h)
  and at 3 h; history coverage of the interval [start or creation, close]; trades in the first 30 days; any trade at all.
- **Caveat:** ordering by id favours markets created early in each window. This is a **coverage probe, not a representative
  return sample**; the outcome counts below must not be read as base rates.

## Results by end-date year
| Year | Markets | NO | YES | 50/50 | Price history | Median coverage | P10 coverage | Median delay to first point (days) | Any trades |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2020 | 17 | 11 | 6 | 0 | 0 | — | — | — | 0 |
| 2021 | 60 | 41 | 18 | 0 | 0 | — | — | — | 0 |
| 2022 | 59 | 35 | 22 | 1 | 1 | 0.00 | 0.00 | 399 | 0 |
| 2023 | 60 | 30 | 28 | 1 | 43 | 0.99 | 0.85 | 0.4 | 4 |
| 2024 | 60 | 42 | 16 | 2 | 60 | 0.99 | 0.61 | 0.4 | 48 |
| 2025 | 60 | 51 | 9 | 0 | 60 | 1.00 | 0.99 | 0.2 | 60 |
| 2026 | 60 | 43 | 11 | 6 | 60 | 1.00 | 0.87 | 0.5 | 60 |

(One 2022 market failed normalisation: `MARKET_ASSET_IDS_MISSING`. 3 h history was available wherever 12 h history was.)

## Fractional payouts exist
Three sampled markets resolved to payouts other than 1/0 or 0.5/0.5. The original normaliser flagged them
`RESOLUTION_AMBIGUOUS` (refusing to guess, as designed); they are now represented as `FRACTIONAL` with an explicit No payout:

| Market | End year | Yes payout | No payout | Source detail |
|---|---|---:|---:|---|
| Will Floyd Mayweather beat Logan Paul in their boxing exhibition match? | 2021 | 0.90 | 0.10 | CTF payouts [900000, 100000] |
| Will Ethereum switch to Proof-of-Stake (EIP-3675) by February 22, 2022? | 2022 | 0.04451 | 0.95549 | CTF payouts [44510, 955490] |
| (To be Emergency Resolved) Will Amber Heard be found guilty of defaming Johnny Depp? | 2023 | 0.20 | 0.80 | UMA `price` = sentinel "69" (settled outside the oracle) |

The table columns above are NO / YES / 50-50 counts and exclude these three (one each in 2021, 2022 and 2023).
Migration `0002_fractional_outcomes.sql` adds `FRACTIONAL` and a consistency-checked `no_payout` column.

## 50/50 resolutions are a real, rules-driven tail risk
10 of 376 sampled markets (2.7%) resolved 50/50. Six are a single 2026 family of "X before GTA VI?" race markets
(China invades Taiwan, Trump out as President, Jesus Christ returns, bitcoin $1m, new Rihanna album, new Playboi Carti album).
Their rules state: *"If neither occurs by July 31, 2026, 11:59 PM ET, this market will resolve to 50-50."*
The China-Taiwan No token opened at 0.82 and redeemed at 0.50, a loss of about 39% although the event never happened.

In the open universe, **10,478 of 78,855 Yes/No markets (13.3%) contain a 50/50 clause** (mostly sports cancellation edge cases,
plus finance and GPU-rental markets). The normaliser now flags these (`RESOLUTION_SPLIT_CLAUSE`) and the research maths has
`expectedReturnWithSplit()`. Distinguishing an edge-case clause from a default-outcome clause still needs review (Phase 3 resolution analysis).

## Consequences for research design
1. **Historical executable fills cannot be reconstructed.** TE-01 backtests can use 12 h price paths (and trades for markets closed
   from Dec 2023), but entries must be labelled *price-observed*, not *executable*. Depth-aware results need prospective book archiving.
2. **Usable price-history window starts in 2023.** Markets ending 2020–2022 (AMM era) have outcomes but no prices, so they serve
   base-rate (TE-02) and outcome-frequency work only.
3. **Trade-level studies start with markets closed from Dec 2023**, so roughly three years of resolved markets are available, which limits
   the number of independent resolved events for tail-heavy strategies.
4. Fine-grained history decays (1-minute ≥ 7 days, 5-minute ≥ 60 days, 30-minute ≥ 90 days). The worker must archive prospectively from day one.
5. Some markets' history covers only part of their life (2024 P10 coverage 0.61). Coverage is a per-market data-quality field, not an assumption.

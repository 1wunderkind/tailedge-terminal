# Fee mapping — 2026-11-30

Live read of Gamma market metadata and `GET https://clob.polymarket.com/fee-rate?token_id=`. Observation time `2026-11-30T13:42:51.874Z`. The fixture is `tests/fixtures/polymarket/fee-samples-2026-11-30.json`.

The documented taker fee is `C × feeRate × p × (1 - p)`. Gamma `feeSchedule.rate` is the decimal rate in that formula. The CLOB schema describes `base_fee` as basis points.

| Market | feeType | Gamma rate | CLOB base_fee | base_fee / 10000 | base_fee / 100000 | Research status |
|---|---|---:|---:|---:|---:|---|
| Xi Jinping out before 2027? | politics_fees | 0.01 | 1000 | 0.10 | 0.01 | uncertain |
| Gavin Newsom 2028 nomination | politics_elections_fees | 0.05 | 1000 | 0.10 | 0.01 | uncertain |
| Bitcoin 150k by end of 2026 | crypto_fees_v2 | 0.01 | 1000 | 0.10 | 0.01 | uncertain |
| OpenAI IPO market cap | finance_prices_fees | 0.05 | 1000 | 0.10 | 0.01 | uncertain |
| US recession by end of 2026 | economics_fees | 0.01 | 1000 | 0.10 | 0.01 | uncertain |
| Ari Weinstein leaves OpenAI | tech_fees | 0.05 | 1000 | 0.10 | 0.01 | uncertain |
| Trump Gold Cards | general_fees | 0.05 | 1000 | 0.10 | 0.01 | uncertain |
| Obama divorce before 2027 | culture_fees | 0.01 | 1000 | 0.10 | 0.01 | uncertain |

`base_fee` was 1000 on every positive-fee sample. Dividing by 10,000 matches neither 0.01 nor 0.05. Dividing by 100,000 matches the 0.01 markets and misses the 0.05 markets. One scale does not reconcile the two fields, so a market that carries both stays `uncertain`. The formula is not applied to those markets.

A separate read at about `2026-11-30T13:43:05Z` of "Will China invade Taiwan by end of 2026?" (`567621`) had Gamma `feesEnabled: false`, no fee schedule, and CLOB `base_fee: 0`. That explicit disabled flag is stored as fee rate 0 with reason `fees_disabled`. It is not used as a default for markets that omit the flag.

# CLOB book `timestamp` semantics — experiment (Sprint 02 item 4)

**Conclusion: the `timestamp` on CLOB order books is the time of the book's LAST CHANGE, not the time of observation.**
Freshness must therefore be measured from *confirmation* time (local receipt of a REST snapshot, or WebSocket
liveness for that asset). Implemented as `assessBookFreshness()` in `packages/providers/src/polymarket/clob.ts`.

Script: `scripts/research/book-timestamp.ts` · Date: 2026-11-28 · Read-only public endpoints.
Raw outputs: `docs/research/data/book-timestamp-*.json`.

## Hypotheses
- **H1 (last change):** the timestamp changes if and only if the book hash changes. On an unchanged book it stays frozen,
  and the gap to local receipt grows in step with wall-clock time.
- **H2 (response time):** the timestamp advances on every poll, with a small, roughly constant lag.

## Design
REST `GET /book` polled every 5 s for every token in two groups:
- **Active:** No tokens of the 15 highest 24h-volume Yes/No markets.
- **Quiet:** 15 No tokens sampled (seed 7) from 3,610 open Yes/No markets that accept orders, have < USD 5 24h volume
  and > USD 5k lifetime volume, excluding sports.

Batch `POST /books` was also queried every 6th poll, and the server clock (`GET /time`) every 12th.

## Results
| Run | Tokens | Polls/token | Hash changes | Timestamp changes | ts changed, hash same | hash changed, ts same | ts went backwards | ts after receipt |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 1 (10 min) | 15 active | 120 | 1,102 | 1,102 | 0 | 0 | 0 | 0 |
| 2 (6 min) | 15 active | 72 | 619 | 619 | 0 | 0 | 0 | 0 |
| 2 (6 min) | 15 quiet | 72 | 176 | 176 | 0 | 0 | 0 | 0 |
| **Total** | | | **1,897** | **1,897** | **0** | **0** | **0** | **0** |

Quiet books that did not change during run 2 (timestamp frozen, lag growing exactly with the 6-minute run):

| Market | Lag at start | Lag at end |
|---|---:|---:|
| Will the Republican Party candidate win the 2026 … | 4.66 h | 4.76 h |
| Will the Democratic Party candidate win the 2026 … | 0.33 h | 0.43 h |
| Will North Korea recognize Israel by December 31 … | 0.12 h | 0.22 h |

On the active books inspected in run 1 the lag ranged from about 50 ms to 30 s (per-token medians 0.8–5.2 s), consistent with the time since each book's last update.

**H1 is supported without exception; H2 is rejected.**

## Side observations
- The server clock (`/time`, integer seconds) was 245–488 ms behind the local clock, consistent with truncation to
  whole seconds (expected bias −500…0 ms). No material skew was detected.
- Batch `/books` matched the corresponding single `/book` (same hash and timestamp) in 237 of 300 comparisons on active
  books. The requests were sequential, so differences are expected on active books; this run does **not** establish that
  batch and single responses diverge.
- Run 1's quiet group was empty because of a selection bug: it filtered 24h volume > 0, but the 500 lowest-volume markets
  all had 0. This was caught and fixed. Gamma `/markets` also silently caps `limit` at 100.

## Consequences
1. A quiet book with an hours-old timestamp is **not stale** if it was just fetched; gating on the timestamp would
   wrongly block exactly the illiquid tail markets TailEdge studies.
2. Staleness = time since the state was last **confirmed**: REST receipt, or, for WS-maintained books, the latest
   snapshot or delta for that asset on a connection whose PING/PONG is healthy.
3. The provider timestamp is still useful as a **"last activity"** metric (book dormancy) and is stored as
   `book_snapshots.source_ts` with that meaning.

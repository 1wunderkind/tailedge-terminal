# CLOB market WebSocket — soak, reconciliation and limits (2026-11-28)

**Conclusion:** the market channel is usable as the primary book feed, provided the client (1) keeps the initial
subscription ≤ 750 assets, (2) reconnects automatically (unsolicited drops happen, about every 15–20 minutes on one
connection), (3) re-verifies a snapshot per asset after every (re)connect, and (4) reconciles against REST periodically.
With those rules, the locally maintained books matched REST in every check that was not a timing race.

Scripts: `scripts/research/ws-soak.ts`, `ws-sub-limit.ts`, `ws-sub-scope.ts`. Data: `docs/research/data/ws-*`.
All connections were read-only public subscriptions from a Claude Code cloud container, via its egress proxy.

## 1. Soak runs
| | Main run | Diagnostic run |
|---|---|---|
| Window (UTC) | 22:35:50 – 23:35:50 (60 min) | 23:03:49 – 23:23:49 (20 min, overlapping) |
| Assets | 100 (both outcomes of the 50 top-24h-volume Yes/No v1 markets) | same set |
| Messages | 464,228 (462,811 `price_change`, 1,301 `book`, 350 `last_trade_price`, 4 `tick_size_change`) | 146,618 |
| Throughput | median 123 msg/s per minute (min 105, max 207) | — |
| Connections | 6 (1 initial + 2 forced + 3 after unsolicited drops) | 3 (1 + 2 forced) |
| Unsolicited closes | **3, all code 1006** (abnormal closure, no close frame) at +16.0, +27.2, +29.8 min | **0** |
| Reconnect after unsolicited close | ≈ 0.8 s to re-open (backoff starts at 0.5 s, with jitter) | — |
| Forced disconnects → all 100 snapshots back | 2,314 ms, 2,391 ms | 2,353 ms, 2,403 ms |
| PING/PONG | 356 PONGs; max gap 20.0 s (spans forced reconnects) | 117; max 20.0 s |
| Dynamic subscribe (1 extra asset) | snapshot within 10 s | snapshot within 10 s |
| After `unsubscribe` | 0 updates in 5 min (weak evidence: the asset may simply have been quiet) | 0 in 5 min |

**Drop attribution.** The main run's 23:05:37 drop fell inside the diagnostic window, and the diagnostic connection stayed
up. So the drops are per-connection rather than an outage of the shared network path. Whether they come from Polymarket or
from this container's egress proxy is **not determined**. The design treats them as normal and recovers automatically.

## 2. REST reconciliation
Every 60 s, 5 assets (rotating) were fetched via `GET /book` and compared with the locally maintained book
(initial `book` snapshot + `price_change` deltas, where `size` is the new aggregate and `"0"` removes the level).

| Run | Checks | Exact match | REST newer than last WS update | REST older than last WS update | Same timestamp, differ |
|---|---:|---:|---:|---:|---:|
| Main (script revision 1) | 295 | 284 (96.3%) | 4 | 5 | 2 |
| Diagnostic (revision 2) | 95 | **95 (100%)** | 0 | 0 | 0 |

- **Timing races (9):** REST and WS observed a moving book a few ms apart (|Δt| = 1–151 ms, one 1,882 ms). Not divergence.
- **Same-timestamp mismatches (2):** both had an **identical book hash** on REST and WS, so the books were the same state.
  The mismatch came from the comparison in revision 1, which keyed price levels by raw string. Revision 2 keys levels by
  canonical decimal (`"0.50"` ≡ `"0.5"`) and classifies races three ways; it produced no mismatch of any kind.
  Revision 1 also labelled REST-older races as "divergent"; the table above re-classifies them from the logged timestamps.
- **No unexplained divergence was observed** in 390 checks.

## 3. Subscription limits (measured; undocumented)
| Test | Result |
|---|---|
| Initial subscription of 500 / 750 assets (two disjoint token sets) | all snapshots delivered (first in ≈ 1.0–1.4 s) |
| Initial subscription of 751, 753, 755, 757, 760, 775, 790, 800, 900, 950, 999, 1,000, 1,250, 1,500, 2,000, 5,000 | **0–6 snapshots**, while `price_change` deltas kept flowing; no error or close |
| 100 initial + **one dynamic `subscribe` of 751** | all 851 snapshots delivered |
| 500 initial + dynamic 500 | 1,000 / 1,000 |
| 500 initial + dynamic 250 × 3 | 1,250 / 1,250 |

So the cap is **750 assets in the initial subscription message**. It is a count limit (same cutoff on two token sets with
different payload sizes), it fails silently, and it does not apply to dynamic subscribes. Per-connection totals above 1,250
were not tested.

## 4. Book timestamp lag on the WebSocket
`book` events carry the same last-change timestamp as REST: lag at receipt median 0.1–1.3 s, p90 24–42 s, max ≈ 18 min.
Consistent with `docs/research/BOOK_TIMESTAMP_SEMANTICS.md`.

## 5. Requirements for the WebSocket adapter (implemented in Sprint 02)
1. Initial subscription ≤ 750 assets; add the rest with dynamic `subscribe` batches.
2. Track snapshot receipt per asset; ignore (and count) deltas for assets without a snapshot; re-request missing ones.
3. Key price levels by canonical decimal.
4. Reconnect on any close with exponential backoff + jitter (start 0.5 s, cap 30 s); after reconnect, mark every asset
   unconfirmed until its new snapshot arrives.
5. Send `PING` every 10 s; treat a missing `PONG` for > 30 s as a dead connection.
6. Confirmation time per asset = last snapshot/delta on a live connection, feeding `assessBookFreshness()`.
7. Periodic REST reconciliation on a rotating sample; on a non-race mismatch, re-seed from REST and record a data-quality event.

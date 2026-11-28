# Quantitative methodology
For No price c and Yes probability q, gross win ROI=(1-c)/c, loss=-1, EV=(1-q)/c-1, edge=1-c-q. With all-in per-share cost a, EV=(1-q)/a-1; simple annualized EV=EV*365/T, not repeatable yield. Kelly=(1-q-a)/(1-a) for binary full payout, clamp to zero and apply fractional sizing/limits. Walk asks for buy VWAP and bids for exit; never double count slippage already in VWAP. Distinguish forecast uncertainty from calibrated intervals. TE-01 naive/category historical underwriting; TE-02 independent forecasts; TE-03 structural consistency; TE-04 wallet behaviour. Compare after costs, drawdown, expected shortfall, time-weighted returns, capital-days and calibration. No look-ahead or survivorship bias. Historical model leakage makes retrospective LLM tests exploratory.

## Extensions implemented (2026-11-28, `packages/core`)
- Non-standard payouts: with P(YES)=q, P(50/50)=s, EV=((1−q−s)·1 + s·0.5)/a − 1 (`expectedReturnWithSplit`). Fractional
  payouts are recorded per market (`noPayout`) for backtests. Example: in a "before GTA VI" race market a No bought at 0.82
  redeemed at 0.50 (−39%) although the event did not occur.
- Fees: `fee = shares × rate × (p(1−p))^exponent`, per fill level, from the market's Gamma `feeSchedule`; the all-in cost `a`
  = (VWAP notional + fees) / shares. Rebates are excluded (account-tier dependent).
- Worked example (fixture-tested): c = a = 0.90, q = 0.05, T = 180 → EV 5.56%, edge 5 pp, break-even P(YES) 10%,
  simple annualised 11.27%, full Kelly 0.5.

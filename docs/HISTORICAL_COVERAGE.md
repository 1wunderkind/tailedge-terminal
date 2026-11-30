# Historical price coverage — 2026-11-30

One closed market was sampled for each year below. The call was `GET https://clob.polymarket.com/prices-history?interval=max&fidelity=1440` except the 2022 row, which used fidelity `10080` during an earlier pass and was still empty. Observation time for the 2023–2026 rows: `2026-11-30T13:43:57.043Z`. Fixture: `tests/fixtures/polymarket/price-history-coverage.json`.

This is a sample, not a census.

| Year | Market | End | HTTP | Points | First timestamp |
|---|---|---|---:|---:|---|
| 2020 | Will Joe Biden get Coronavirus before the election? | 2020-11-04 | 200 | 0 | none |
| 2021 | Will Airbnb begin publicly trading before Jan 1, 2021? | 2021-01-02 | 200 | 0 | none |
| 2022 | Princeton remains the top US News national university in 2022 | 2022-01-01 | 200 | 0 | none |
| 2023 | Will Donald Trump be President of the USA on January 6, 2023? | 2023-01-06 | 200 | 0 | none |
| 2024 | Ron DeSantis 2024 Republican nomination | 2024-09-10 | 200 | 568 | 1671148807 |
| 2025 | Will 2024 be the hottest year on record? | 2025-03-01 | 200 | 360 | 1705449603 |
| 2026 | US recession in 2025? | 2026-02-28 | 200 | 359 | 1736380803 |

Empty arrays were empty in the response. They are not stored as price rows. A failed request would be recorded as unavailable rather than as zero points. No historical order-book endpoint was tested, so these prices are not executable history.

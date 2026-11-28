-- TailEdge Terminal - migration 0002: fractional resolutions
-- Finding 2026-11-28: markets can resolve to arbitrary payout vectors (e.g. Yes 0.9 / No 0.1,
-- Yes 0.04451 / No 0.95549), not only YES / NO / 50-50. Additive change only.

BEGIN;

ALTER TABLE market_outcomes DROP CONSTRAINT market_outcomes_outcome_check;
ALTER TABLE market_outcomes ADD CONSTRAINT market_outcomes_outcome_check
  CHECK (outcome IN ('YES','NO','SPLIT_50_50','FRACTIONAL'));

-- Redemption value of one No share; NULL only for rows written before this migration (none in production).
ALTER TABLE market_outcomes ADD COLUMN no_payout numeric CHECK (no_payout >= 0 AND no_payout <= 1);
ALTER TABLE market_outcomes ADD CONSTRAINT market_outcomes_payout_consistent CHECK (
  no_payout IS NULL
  OR (outcome = 'NO' AND no_payout = 1)
  OR (outcome = 'YES' AND no_payout = 0)
  OR (outcome = 'SPLIT_50_50' AND no_payout = 0.5)
  OR (outcome = 'FRACTIONAL' AND no_payout NOT IN (0, 0.5, 1))
);

INSERT INTO schema_migrations (version) VALUES ('0002_fractional_outcomes');

COMMIT;

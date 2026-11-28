\set ON_ERROR_STOP on
-- Valid rows for every outcome kind
INSERT INTO markets (source_market_id, condition_id, protocol_version, asset_id_kind, raw) VALUES
  ('f1','0xf1','v1','clobTokenId','{}'), ('f2','0xf2','v1','clobTokenId','{}'), ('f3','0xf3','v1','clobTokenId','{}');
INSERT INTO market_outcomes (market_id, outcome, no_payout, basis, confidence, observed_at, raw)
SELECT id, 'FRACTIONAL', 0.95549, 'tokens.final_price', 'documented', now(), '{}' FROM markets WHERE source_market_id = 'f1';
INSERT INTO market_outcomes (market_id, outcome, no_payout, basis, confidence, observed_at, raw)
SELECT id, 'SPLIT_50_50', 0.5, 'tokens.final_price', 'documented', now(), '{}' FROM markets WHERE source_market_id = 'f2';
DO $$ BEGIN
  -- inconsistent: outcome NO with payout 0.8
  BEGIN
    INSERT INTO market_outcomes (market_id, outcome, no_payout, basis, confidence, observed_at, raw)
    SELECT id, 'NO', 0.8, 'x', 'documented', now(), '{}' FROM markets WHERE source_market_id = 'f3';
    RAISE EXCEPTION 'inconsistent outcome accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  -- FRACTIONAL may not carry a standard payout
  BEGIN
    INSERT INTO market_outcomes (market_id, outcome, no_payout, basis, confidence, observed_at, raw)
    SELECT id, 'FRACTIONAL', 1, 'x', 'documented', now(), '{}' FROM markets WHERE source_market_id = 'f3';
    RAISE EXCEPTION 'FRACTIONAL with payout 1 accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT no_payout FROM market_outcomes WHERE outcome = 'FRACTIONAL') <> 0.95549 THEN RAISE EXCEPTION 'payout not exact'; END IF;
END $$;
SELECT 'ALL 0002 CHECKS PASSED' AS result;

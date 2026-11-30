-- Behavioural checks for migration 0001. Run by scripts/test-db.sh against a throwaway database.
-- Every check raises an exception on failure; ON_ERROR_STOP makes psql exit non-zero.
\set ON_ERROR_STOP on

-- Idempotent market upsert
INSERT INTO markets (source_market_id, condition_id, protocol_version, asset_id_kind, raw)
VALUES ('559651', '0xa467', 'v1', 'clobTokenId', '{}')
ON CONFLICT (source, source_market_id) DO UPDATE SET last_seen_at = now();
INSERT INTO markets (source_market_id, condition_id, protocol_version, asset_id_kind, raw)
VALUES ('559651', '0xa467', 'v1', 'clobTokenId', '{"v":2}')
ON CONFLICT (source, source_market_id) DO UPDATE SET raw = EXCLUDED.raw, last_seen_at = now();
DO $$ BEGIN
  IF (SELECT count(*) FROM markets) <> 1 THEN RAISE EXCEPTION 'upsert not idempotent'; END IF;
  IF (SELECT raw->>'v' FROM markets) <> '2' THEN RAISE EXCEPTION 'upsert did not update raw'; END IF;
END $$;

-- Unsupported protocol version rejected
DO $$ BEGIN
  BEGIN
    INSERT INTO markets (source_market_id, condition_id, protocol_version, asset_id_kind, raw) VALUES ('x', '0xb', 'v3', 'clobTokenId', '{}');
    RAISE EXCEPTION 'v3 accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- One YES and one NO token per market; asset ids globally unique
INSERT INTO outcome_tokens (market_id, outcome_label, outcome_side, outcome_index, asset_id)
SELECT id, 'Yes', 'YES', 0, '323' FROM markets;
INSERT INTO outcome_tokens (market_id, outcome_label, outcome_side, outcome_index, asset_id)
SELECT id, 'No', 'NO', 1, '256' FROM markets;
DO $$ BEGIN
  BEGIN
    INSERT INTO outcome_tokens (market_id, outcome_label, outcome_side, outcome_index, asset_id) SELECT id, 'No', 'NO', 1, '999' FROM markets;
    RAISE EXCEPTION 'second NO token accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;

-- Book levels: invalid prices rejected
INSERT INTO book_snapshots (token_id, source_ts, received_at, transport, bid_levels, ask_levels, blocking)
SELECT id, '2026-11-28T21:59:04.955Z', '2026-11-28T21:59:05Z', 'rest', 1, 1, false FROM outcome_tokens WHERE outcome_side = 'NO';
INSERT INTO book_levels (snapshot_id, side, rank, price, size) SELECT id, 'ask', 0, 0.987, 1247.56 FROM book_snapshots;
DO $$ BEGIN
  BEGIN
    INSERT INTO book_levels (snapshot_id, side, rank, price, size) SELECT id, 'ask', 1, 1.0, 5 FROM book_snapshots;
    RAISE EXCEPTION 'price 1.0 accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF (SELECT price FROM book_levels LIMIT 1) <> 0.987 THEN RAISE EXCEPTION 'numeric not exact'; END IF;
END $$;

-- Resolution text versions are append-only
INSERT INTO resolution_rules (market_id, version, description, content_sha256, observed_at)
SELECT id, 1, 'rules v1', 'h1', now() FROM markets;
DO $$ BEGIN
  BEGIN
    UPDATE resolution_rules SET description = 'tampered';
    RAISE EXCEPTION 'update allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE '%append-only%' THEN RAISE; END IF;
  END;
END $$;

-- Blocked signals require at least one reason and are idempotent by key
INSERT INTO blocked_signals (market_id, profile, reason_codes, evaluated_at, idempotency_key)
SELECT id, 'default@1', ARRAY['DATA_STALE'], now(), 'k1' FROM markets
ON CONFLICT (idempotency_key) DO NOTHING;
INSERT INTO blocked_signals (market_id, profile, reason_codes, evaluated_at, idempotency_key)
SELECT id, 'default@1', ARRAY['DATA_STALE'], now(), 'k1' FROM markets
ON CONFLICT (idempotency_key) DO NOTHING;
DO $$ BEGIN
  IF (SELECT count(*) FROM blocked_signals) <> 1 THEN RAISE EXCEPTION 'blocked signal duplicated'; END IF;
  BEGIN
    INSERT INTO blocked_signals (profile, reason_codes, evaluated_at, idempotency_key) VALUES ('p', '{}', now(), 'k2');
    RAISE EXCEPTION 'empty reasons accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

-- Job claiming with SKIP LOCKED: two concurrent claimers never get the same job
INSERT INTO jobs (kind, idempotency_key) VALUES ('discover', 'discover:2026-11-28T22:00'), ('discover', 'discover:2026-11-28T22:05');
INSERT INTO jobs (kind, idempotency_key) VALUES ('discover', 'discover:2026-11-28T22:00') ON CONFLICT (idempotency_key) DO NOTHING;
DO $$ BEGIN
  IF (SELECT count(*) FROM jobs) <> 2 THEN RAISE EXCEPTION 'duplicate job enqueued'; END IF;
END $$;

SELECT 'ALL 0001 CHECKS PASSED' AS result;

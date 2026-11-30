-- TailEdge Terminal - migration 0003: migration checksums, rules flags, condition-conflict rejections
-- Additive only.
BEGIN;

-- The runner records a SHA-256 of each applied migration file and refuses to run if an applied file was edited.
ALTER TABLE schema_migrations ADD COLUMN checksum text;

-- Heuristic rules features detected at ingestion (see mapper.detectSplitClause). NULL = not evaluated.
ALTER TABLE markets ADD COLUMN rules_split_clause boolean;

-- Last time a rejected market was observed (first observation stays in observed_at).
ALTER TABLE market_rejections ADD COLUMN last_seen_at timestamptz;

INSERT INTO schema_migrations (version) VALUES ('0003_migration_checksums_and_rules_flags');
COMMIT;

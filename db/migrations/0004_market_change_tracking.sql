-- TailEdge Terminal - migration 0004: change-driven market writes. Additive only.
-- Discovery pages ~145k open markets every 5 minutes; rewriting unchanged rows would cost ~400 MB of
-- write traffic per cycle. The ingestion path skips a market when the SHA-256 of its raw payload is unchanged.
BEGIN;
ALTER TABLE markets ADD COLUMN raw_sha256 text;
-- When the market's content last changed (first_seen_at on insert). last_seen_at is refreshed at most hourly.
ALTER TABLE markets ADD COLUMN last_changed_at timestamptz;
CREATE INDEX market_snapshots_market_time_idx ON market_snapshots (market_id, received_at DESC);

-- One row per discovery run: coverage and outcome counts for the Command Center and Data Quality views.
CREATE TABLE discovery_runs (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id           bigint REFERENCES jobs(id),
  started_at       timestamptz NOT NULL,
  finished_at      timestamptz,
  complete         boolean,
  pages            integer NOT NULL DEFAULT 0,
  seen             integer NOT NULL DEFAULT 0,
  persisted_new    integer NOT NULL DEFAULT 0,
  persisted_changed integer NOT NULL DEFAULT 0,
  unchanged        integer NOT NULL DEFAULT 0,
  rejected         integer NOT NULL DEFAULT 0,
  out_of_scope     integer NOT NULL DEFAULT 0,
  by_category      jsonb NOT NULL DEFAULT '{}',
  reject_codes     jsonb NOT NULL DEFAULT '{}',
  issues           jsonb NOT NULL DEFAULT '[]'
);
INSERT INTO schema_migrations (version) VALUES ('0004_market_change_tracking');
COMMIT;

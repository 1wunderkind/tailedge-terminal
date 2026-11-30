-- Phase 1 core schema. Later research tables stay in the schema proposal until those phases.
-- Monetary and price columns have no zero default: missing data stays missing.
BEGIN;

CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL,
  external_id text NOT NULL,
  slug text,
  title text NOT NULL,
  description text,
  category text,
  created_at_source timestamptz,
  deadline_source timestamptz,
  tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, external_id)
);

CREATE TABLE markets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint REFERENCES events (id),
  source text NOT NULL,
  external_id text NOT NULL,
  condition_id text NOT NULL,
  slug text,
  title text NOT NULL,
  description text,
  resolution_source text,
  category text,
  active boolean,
  closed boolean,
  accepting_orders boolean,
  created_at_source timestamptz,
  deadline_source timestamptz,
  closed_at_source timestamptz,
  volume numeric(38, 8),
  liquidity numeric(38, 8),
  fee_rate numeric(10, 8),
  fee_rate_status text NOT NULL,
  fee_type text,
  clob_base_fee integer,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, external_id),
  UNIQUE (condition_id)
);

CREATE TABLE outcome_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id bigint NOT NULL REFERENCES markets (id),
  token_id text NOT NULL UNIQUE,
  label text NOT NULL,
  label_normalized text NOT NULL,
  source_index integer NOT NULL,
  UNIQUE (market_id, label_normalized)
);

CREATE TABLE market_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id bigint NOT NULL REFERENCES markets (id),
  source_timestamp timestamptz,
  received_at timestamptz NOT NULL,
  best_bid numeric(10, 6),
  best_ask numeric(10, 6),
  midpoint numeric(10, 6),
  spread numeric(10, 6),
  volume numeric(38, 8),
  liquidity numeric(38, 8),
  quality text NOT NULL,
  idempotency_key text NOT NULL UNIQUE
);

CREATE TABLE book_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id text NOT NULL,
  market_condition_id text,
  source_timestamp timestamptz,
  received_at timestamptz NOT NULL,
  book_hash text,
  tick_size numeric(10, 6),
  min_order_size numeric(38, 8),
  quality text NOT NULL,
  reject_reason text,
  idempotency_key text NOT NULL UNIQUE
);

CREATE TABLE book_levels (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id bigint NOT NULL REFERENCES book_snapshots (id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('bid', 'ask')),
  level_index integer NOT NULL,
  price numeric(10, 6) NOT NULL,
  size numeric(38, 8) NOT NULL,
  UNIQUE (snapshot_id, side, level_index)
);

CREATE TABLE price_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id text NOT NULL,
  source_timestamp timestamptz NOT NULL,
  price numeric(10, 6) NOT NULL,
  resolution_seconds integer,
  source text NOT NULL,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, token_id, source_timestamp, resolution_seconds)
);

CREATE TABLE resolution_rules (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id bigint NOT NULL REFERENCES markets (id),
  version integer NOT NULL,
  rules_text text NOT NULL,
  resolution_source text,
  observed_at timestamptz NOT NULL,
  content_hash text NOT NULL,
  UNIQUE (market_id, version)
);

CREATE TABLE jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_type text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL,
  locked_by text,
  locked_until timestamptz,
  attempt integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE system_health (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  service text NOT NULL,
  observed_at timestamptz NOT NULL,
  status text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  entity text,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE settings (
  key text PRIMARY KEY,
  version integer NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  raised_at timestamptz NOT NULL DEFAULT now(),
  severity text NOT NULL,
  code text NOT NULL,
  message text NOT NULL,
  acknowledged_at timestamptz
);

CREATE INDEX markets_event_id_idx ON markets (event_id);
CREATE INDEX market_snapshots_market_time_idx ON market_snapshots (market_id, source_timestamp);
CREATE INDEX book_snapshots_token_time_idx ON book_snapshots (token_id, source_timestamp);
CREATE INDEX price_history_token_time_idx ON price_history (token_id, source_timestamp);
CREATE INDEX jobs_status_idx ON jobs (status, locked_until);

COMMIT;

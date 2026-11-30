-- TailEdge Terminal - migration 0001: Phase 1 foundation
-- Scope: market metadata, outcome tokens, resolution text versions, outcomes,
--        order-book snapshots, rejected/blocked records, and operational tables.
-- Later migrations add forecasting, signals, wallet intelligence, paper ledger, backtests.
--
-- Conventions
--   * All timestamps are timestamptz (UTC). Source, receipt and insertion times are separate columns.
--     A NULL source time means "unknown" and is never back-filled with now().
--   * Prices / sizes / money use NUMERIC (exact). No floats for amounts.
--   * Natural keys from the provider are UNIQUE; writes are idempotent via ON CONFLICT.
--   * Non-destructive: this migration creates objects only.

BEGIN;

CREATE TABLE schema_migrations (
  version     text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- market data
CREATE TABLE events (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source            text NOT NULL DEFAULT 'polymarket',
  source_event_id   text NOT NULL,
  slug              text,
  title             text,
  raw               jsonb,
  first_seen_at     timestamptz NOT NULL DEFAULT now(),
  last_seen_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_event_id)
);

CREATE TABLE markets (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source               text NOT NULL DEFAULT 'polymarket',
  source_market_id     text NOT NULL,             -- Gamma market id
  condition_id         text NOT NULL,
  question_id          text,
  slug                 text,
  question             text,
  protocol_version     text NOT NULL CHECK (protocol_version IN ('v1','v2')),
  asset_id_kind        text NOT NULL CHECK (asset_id_kind IN ('clobTokenId','positionId')),
  neg_risk             boolean,
  fee_type             text,
  fees_enabled         boolean,                   -- NULL = unknown
  fee_rate             numeric,
  fee_exponent         numeric,
  fee_taker_only       boolean,
  tick_size            numeric,
  min_order_size_usdc  numeric,
  category             text,
  active               boolean,
  closed               boolean,
  archived             boolean,
  accepting_orders     boolean,
  enable_order_book    boolean,
  source_created_at    timestamptz,
  start_date           timestamptz,
  end_date             timestamptz,
  closed_time          timestamptz,
  volume_usdc          numeric,
  liquidity_usdc       numeric,
  first_seen_at        timestamptz NOT NULL DEFAULT now(),
  last_seen_at         timestamptz NOT NULL DEFAULT now(),
  raw                  jsonb NOT NULL,            -- latest raw payload for provenance
  UNIQUE (source, source_market_id),
  UNIQUE (source, condition_id)
);
CREATE INDEX markets_open_idx ON markets (end_date) WHERE closed IS NOT TRUE;

CREATE TABLE market_events (
  market_id  bigint NOT NULL REFERENCES markets(id),
  event_id   bigint NOT NULL REFERENCES events(id),
  PRIMARY KEY (market_id, event_id)
);

CREATE TABLE outcome_tokens (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id      bigint NOT NULL REFERENCES markets(id),
  outcome_label  text NOT NULL,
  outcome_side   text NOT NULL CHECK (outcome_side IN ('YES','NO')),
  outcome_index  smallint NOT NULL,
  asset_id       text NOT NULL,                   -- CTF token id (v1) or position id (v2)
  UNIQUE (market_id, outcome_side),
  UNIQUE (asset_id)
);

-- Markets that failed normalisation remain inspectable with reasons.
CREATE TABLE market_rejections (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source            text NOT NULL DEFAULT 'polymarket',
  source_market_id  text NOT NULL,
  reason_codes      text[] NOT NULL CHECK (cardinality(reason_codes) > 0),
  issues            jsonb NOT NULL,
  raw               jsonb NOT NULL,
  observed_at       timestamptz NOT NULL,
  inserted_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_market_id, reason_codes)
);

CREATE TABLE market_snapshots (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id          bigint NOT NULL REFERENCES markets(id),
  received_at        timestamptz NOT NULL,
  yes_best_bid       numeric,
  yes_best_ask       numeric,
  yes_last_trade     numeric,
  volume_usdc        numeric,
  liquidity_usdc     numeric,
  accepting_orders   boolean,
  inserted_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (market_id, received_at)
);

CREATE TABLE price_history (
  token_id            bigint NOT NULL REFERENCES outcome_tokens(id),
  source_ts           timestamptz NOT NULL,
  price               numeric NOT NULL CHECK (price >= 0 AND price <= 1),
  resolution_seconds  integer NOT NULL CHECK (resolution_seconds >= 0),
  source_endpoint     text NOT NULL,
  inserted_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (token_id, resolution_seconds, source_ts)
);

-- ---------------------------------------------------------------- order books
CREATE TABLE book_snapshots (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id           bigint NOT NULL REFERENCES outcome_tokens(id),
  source_ts          timestamptz NOT NULL,        -- provider book timestamp (appears to be last-change time)
  received_at        timestamptz NOT NULL,        -- local receipt
  book_hash          text,
  transport          text NOT NULL CHECK (transport IN ('rest','ws')),
  best_bid           numeric,
  best_ask           numeric,
  bid_levels         integer NOT NULL,
  ask_levels         integer NOT NULL,
  tick_size          numeric,
  issue_codes        text[] NOT NULL DEFAULT '{}',
  blocking           boolean NOT NULL,
  inserted_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (token_id, received_at, transport)
);
CREATE INDEX book_snapshots_token_time_idx ON book_snapshots (token_id, received_at DESC);

CREATE TABLE book_levels (
  snapshot_id  bigint NOT NULL REFERENCES book_snapshots(id) ON DELETE CASCADE,
  side         text NOT NULL CHECK (side IN ('bid','ask')),
  rank         smallint NOT NULL CHECK (rank >= 0),  -- 0 = best
  price        numeric NOT NULL CHECK (price > 0 AND price < 1),
  size         numeric NOT NULL CHECK (size > 0),
  PRIMARY KEY (snapshot_id, side, rank)
);

-- ---------------------------------------------------------------- resolution
-- Immutable versions of resolution text; a new row is added whenever the text changes.
CREATE TABLE resolution_rules (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id          bigint NOT NULL REFERENCES markets(id),
  version            integer NOT NULL CHECK (version >= 1),
  description        text,
  resolution_source  text,
  content_sha256     text NOT NULL,
  observed_at        timestamptz NOT NULL,
  inserted_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (market_id, version),
  UNIQUE (market_id, content_sha256)
);

CREATE TABLE market_clarifications (
  id                      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id               bigint NOT NULL REFERENCES markets(id),
  source_clarification_id text NOT NULL,
  content                 text NOT NULL,
  clear_book              boolean,
  source_ts               timestamptz,
  observed_at             timestamptz NOT NULL,
  UNIQUE (market_id, source_clarification_id)
);

CREATE TABLE market_outcomes (
  market_id      bigint PRIMARY KEY REFERENCES markets(id),
  outcome        text NOT NULL CHECK (outcome IN ('YES','NO','SPLIT_50_50')),
  basis          text NOT NULL,                  -- e.g. tokens.final_price
  confidence     text NOT NULL CHECK (confidence IN ('documented','inferred')),
  was_disputed   boolean,
  resolved_at    timestamptz,                    -- NULL if the source gives no resolution time
  observed_at    timestamptz NOT NULL,
  raw            jsonb NOT NULL
);

CREATE TABLE resolution_audit (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id    bigint NOT NULL REFERENCES markets(id),
  source       text NOT NULL,
  status       text,
  outcome      text,
  confidence   text,
  raw          jsonb NOT NULL,
  observed_at  timestamptz NOT NULL
);

-- ---------------------------------------------------------------- research gates
CREATE TABLE blocked_signals (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id       bigint REFERENCES markets(id),
  profile         text NOT NULL,                 -- filter profile name@version
  reason_codes    text[] NOT NULL CHECK (cardinality(reason_codes) > 0),
  detail          jsonb NOT NULL DEFAULT '{}',
  evaluated_at    timestamptz NOT NULL,
  idempotency_key text NOT NULL UNIQUE
);

-- ---------------------------------------------------------------- operations
CREATE TABLE settings (
  key         text NOT NULL,
  version     integer NOT NULL CHECK (version >= 1),
  value       jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text NOT NULL,
  PRIMARY KEY (key, version)
);

-- Durable job queue / scheduler state. Claim with
--   SELECT ... FOR UPDATE SKIP LOCKED  and a lease (locked_until), so a restarted
--   or duplicated Railway worker cannot run the same job concurrently.
CREATE TABLE jobs (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind             text NOT NULL,
  idempotency_key  text NOT NULL UNIQUE,
  payload          jsonb NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','dead')),
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 5,
  run_after        timestamptz NOT NULL DEFAULT now(),
  locked_by        text,
  locked_until     timestamptz,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_claim_idx ON jobs (run_after) WHERE status IN ('queued','running');

CREATE TABLE worker_heartbeats (
  worker_id     text PRIMARY KEY,
  started_at    timestamptz NOT NULL,
  last_beat_at  timestamptz NOT NULL,
  version       text,
  detail        jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE system_health (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  component    text NOT NULL,
  status       text NOT NULL CHECK (status IN ('ok','degraded','down','unknown')),
  detail       jsonb NOT NULL DEFAULT '{}',
  observed_at  timestamptz NOT NULL
);
CREATE INDEX system_health_component_idx ON system_health (component, observed_at DESC);

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor       text NOT NULL,
  action      text NOT NULL,
  entity      text,
  entity_id   text,
  detail      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Append-only enforcement for provenance tables.
CREATE FUNCTION forbid_update_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER resolution_rules_append_only BEFORE UPDATE OR DELETE ON resolution_rules
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER resolution_audit_append_only BEFORE UPDATE OR DELETE ON resolution_audit
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

INSERT INTO schema_migrations (version) VALUES ('0001_foundation');

COMMIT;

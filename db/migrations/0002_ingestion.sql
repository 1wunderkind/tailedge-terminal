-- Sprint 02 ingestion. Rejection rows keep a missing book out of book_snapshots.
-- usdc_size and price have no zero default.
BEGIN;

CREATE TABLE ingestion_rejections (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source text NOT NULL,
  external_id text,
  reason text NOT NULL,
  detail text,
  idempotency_key text NOT NULL UNIQUE,
  observed_at timestamptz NOT NULL
);

CREATE INDEX ingestion_rejections_reason_idx ON ingestion_rejections (reason, observed_at);

COMMIT;

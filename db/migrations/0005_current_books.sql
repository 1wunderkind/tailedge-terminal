-- TailEdge Terminal - migration 0005: current order books for research candidates. Additive only.
-- One row per outcome token, overwritten on every refresh (the latest confirmed state), so the scanner
-- never has to scan the archive. book_snapshots / book_levels remain the (at most hourly) archive.
BEGIN;
CREATE TABLE current_books (
  token_id        bigint PRIMARY KEY REFERENCES outcome_tokens(id),
  source_ts       timestamptz NOT NULL,      -- provider last-change time
  received_at     timestamptz NOT NULL,      -- confirmation time (local receipt)
  transport       text NOT NULL CHECK (transport IN ('rest','ws')),
  book_hash       text,
  best_bid        numeric,
  best_ask        numeric,
  bid_levels      integer NOT NULL,
  ask_levels      integer NOT NULL,
  bids            jsonb NOT NULL,            -- best-first [{price,size}], truncated to the stored depth
  asks            jsonb NOT NULL,
  tick_size       numeric,
  min_order_size  numeric,
  issue_codes     text[] NOT NULL DEFAULT '{}',
  blocking        boolean NOT NULL,
  archived_at     timestamptz                -- last time this book was copied into book_snapshots
);
CREATE INDEX current_books_received_idx ON current_books (received_at);
INSERT INTO schema_migrations (version) VALUES ('0005_current_books');
COMMIT;

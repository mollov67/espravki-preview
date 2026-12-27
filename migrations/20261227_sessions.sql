-- Additive follow-up for espravki.bg.
-- Do not run automatically from the application.
-- Compatible with the live schema from a0f009d067554f0bbdc365a0da94658f0b7f649a
-- and with migrations/20261227_hardening.sql.
-- Apply only after review, against the isolated live database.
-- Apply 20261227_hardening.sql first when that migration is not already applied.

CREATE TABLE IF NOT EXISTS espravki_live_webhook_events (
  event_id text PRIMARY KEY,
  order_id uuid,
  status text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  claim_token text
);

ALTER TABLE espravki_live_webhook_events ADD COLUMN IF NOT EXISTS claim_token text;

CREATE TABLE IF NOT EXISTS espravki_live_admin_sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS espravki_live_admin_sessions_expires_idx
  ON espravki_live_admin_sessions (expires_at);

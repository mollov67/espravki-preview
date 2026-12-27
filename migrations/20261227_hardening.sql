-- Additive hardening for espravki.bg.
-- Do not run automatically from the application.
-- Compatible with the live schema from a0f009d067554f0bbdc365a0da94658f0b7f649a.
-- Apply only after review, against the isolated live database.

ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS espravki_live_orders_request_id_uidx
  ON espravki_live_orders (request_id)
  WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS espravki_live_rate_limits (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  hit_count integer NOT NULL
);

CREATE TABLE IF NOT EXISTS espravki_live_webhook_events (
  event_id text PRIMARY KEY,
  order_id uuid,
  status text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

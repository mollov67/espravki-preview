-- Additive, review-only. Do not initialize numbering or apply to production until readiness is signed.
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS report_ciphertext text;
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS report_token_hash text;
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS report_token_expires_at timestamptz;
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS report_available_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS espravki_report_token_unique ON espravki_live_orders(report_token_hash)
 WHERE report_token_hash IS NOT NULL;
ALTER TABLE espravki_n18_sales ADD COLUMN IF NOT EXISTS test_receipt_pdf text;
-- Refunds are append-only and separate from working data. A verified provider
-- refund reader must populate these; never infer a refund from a withdrawal.
CREATE TABLE IF NOT EXISTS espravki_n18_refunds (
 refund_id text PRIMARY KEY CHECK(refund_id ~ '^re_[A-Za-z0-9]+$'),
 order_id uuid NOT NULL REFERENCES espravki_n18_sales(order_id),
 amount integer NOT NULL CHECK(amount>0),
 refunded_at timestamptz NOT NULL
);

-- Candidate only. Apply on isolated branch first. Accounting rows stay intact.
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS retention_hold boolean NOT NULL DEFAULT false;
ALTER TABLE espravki_live_orders ADD COLUMN IF NOT EXISTS purged_at timestamptz;
-- Explicit completion after all delivery/refund/notice work. A requested withdrawal is not completion.
CREATE TABLE IF NOT EXISTS espravki_n18_counter (
 singleton boolean PRIMARY KEY CHECK(singleton), last_number bigint NOT NULL CHECK(last_number BETWEEN 0 AND 9999999999)
);
CREATE TABLE IF NOT EXISTS espravki_n18_sales (
 order_id uuid PRIMARY KEY REFERENCES espravki_live_orders(id),
 doc_number bigint UNIQUE NOT NULL CHECK(doc_number BETWEEN 1 AND 9999999999),
 charge_id text UNIQUE NOT NULL CHECK(charge_id ~ '^ch_[A-Za-z0-9]+$'),
 amount integer NOT NULL CHECK(amount IN (500,900,2000)),
 issued_at timestamptz NOT NULL,
 delivered_at timestamptz,
 merchant_snapshot jsonb NOT NULL
);
-- No counter seed or destructive operation here. Seed must be independently verified against all prior documents.
-- Expire approvals without retaining their subject details. Purge only explicitly completed records;
-- encrypted_details remains NOT NULL, with a sentinel understood by the application.
CREATE OR REPLACE FUNCTION espravki_n18_register(p_order uuid,p_charge text,p_amount integer,p_issued timestamptz,p_merchant jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint; previous espravki_n18_sales%ROWTYPE; original espravki_live_orders%ROWTYPE;
BEGIN
  SELECT * INTO original FROM espravki_live_orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND OR original.status <> 'paid' OR original.amount<>p_amount THEN RAISE EXCEPTION 'Invalid paid order'; END IF;
  SELECT * INTO previous FROM espravki_n18_sales WHERE order_id=p_order;
  IF FOUND THEN
    IF previous.charge_id<>p_charge OR previous.amount<>p_amount THEN RAISE EXCEPTION 'Conflicting payment'; END IF;
    RETURN previous.doc_number;
  END IF;
  UPDATE espravki_n18_counter SET last_number=last_number+1 WHERE singleton=true RETURNING last_number INTO n;
  IF n IS NULL THEN RAISE EXCEPTION 'Counter not initialized'; END IF;
  INSERT INTO espravki_n18_sales(order_id,doc_number,charge_id,amount,issued_at,merchant_snapshot)
    VALUES(p_order,n,p_charge,p_amount,p_issued,p_merchant);
  RETURN n;
END $$;

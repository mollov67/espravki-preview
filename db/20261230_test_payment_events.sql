-- Candidate SQL for the isolated Stripe test flow; never apply to production as-is.
-- Lock each original sale before recording a refund. Duplicate events are harmless
-- and cannot cause an over-refund even if multiple receipts arrive concurrently.
CREATE OR REPLACE FUNCTION espravki_n18_test_refund(p_order uuid,p_charge text,p_refund text,p_amount int,p_at timestamptz)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE sale espravki_n18_sales%ROWTYPE; prior espravki_n18_refunds%ROWTYPE; total bigint;
BEGIN
 SELECT * INTO sale FROM espravki_n18_sales WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND OR sale.charge_id<>p_charge OR sale.merchant_snapshot->>'eik' IS DISTINCT FROM '000000000'
    OR sale.merchant_snapshot->>'shopNumber' IS DISTINCT FROM 'RF0000000' OR p_amount IS NULL OR p_amount<=0 OR p_at IS NULL OR p_at<sale.issued_at THEN
  RAISE EXCEPTION 'Invalid test refund';
 END IF;
 SELECT * INTO prior FROM espravki_n18_refunds WHERE refund_id=p_refund;
 IF FOUND THEN
  IF prior.order_id<>p_order OR prior.amount<>p_amount OR prior.refunded_at<>p_at THEN
   RAISE EXCEPTION 'Conflicting refund';
  END IF;
  RETURN false;
 END IF;
 SELECT COALESCE(sum(amount),0) INTO total FROM espravki_n18_refunds WHERE order_id=p_order;
 IF total+p_amount>sale.amount THEN RAISE EXCEPTION 'Refund exceeds original charge'; END IF;
 INSERT INTO espravki_n18_refunds(refund_id,order_id,amount,refunded_at) VALUES(p_refund,p_order,p_amount,p_at);
 RETURN true;
END $$;

-- Record verified payment and allocate document number in a single transaction.
-- Receipt rendering can resume independently after a failure.
CREATE OR REPLACE FUNCTION espravki_n18_test_paid(p_order uuid,p_session text,p_charge text,p_amount int,p_issued timestamptz,p_merchant jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
 IF p_session !~ '^cs_test_[A-Za-z0-9]+$' OR p_merchant->>'eik' IS DISTINCT FROM '000000000'
    OR p_merchant->>'shopNumber' IS DISTINCT FROM 'RF0000000' THEN RAISE EXCEPTION 'Synthetic/test data required'; END IF;
 UPDATE espravki_live_orders SET status='paid'
 WHERE id=p_order AND session_id=p_session AND amount=p_amount AND status IN ('pending','paid');
 IF NOT FOUND THEN RAISE EXCEPTION 'Invalid test order'; END IF;
 RETURN espravki_n18_register(p_order,p_charge,p_amount,p_issued,p_merchant);
END $$;

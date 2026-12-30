-- Additive draft migration. Do not apply to production until reviewed and
-- tested with the complete approval / checkout flow on an isolated branch.
CREATE TABLE IF NOT EXISTS espravki_live_approvals (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  scope_ciphertext text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK (NOT (redeemed_at IS NOT NULL AND revoked_at IS NOT NULL)),
  CHECK (scope_ciphertext IS NOT NULL OR redeemed_at IS NOT NULL OR revoked_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS espravki_live_approvals_expiration_idx
  ON espravki_live_approvals(expires_at) WHERE redeemed_at IS NULL AND revoked_at IS NULL;

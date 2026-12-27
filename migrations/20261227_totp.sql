-- Additive follow-up for espravki.bg.
-- Do not run automatically from the application.
-- Compatible with the live schema from a0f009d067554f0bbdc365a0da94658f0b7f649a,
-- migrations/20261227_hardening.sql and migrations/20261227_sessions.sql.
-- Apply only after review, against the isolated live database.
-- Apply the earlier migrations first when they are not already applied.

CREATE TABLE IF NOT EXISTS espravki_live_admin_totp (
  id text PRIMARY KEY,
  last_counter bigint NOT NULL
);

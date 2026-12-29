-- Standard Shipsite sign-in tables (same shapes lib/shipsite-auth.mjs creates
-- on demand). Applying them up front keeps existing sessions valid when the
-- platform auth binding turns on.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shipsite_auth_identities (
  sub TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at_ms INTEGER NOT NULL,
  last_seen_at_ms INTEGER
);
CREATE TABLE IF NOT EXISTS shipsite_auth_attempts (
  state_hash TEXT PRIMARY KEY,
  proof_hash TEXT NOT NULL,
  return_to TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  used_at_ms INTEGER
);
CREATE TABLE IF NOT EXISTS shipsite_relay_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at_ms INTEGER NOT NULL
);

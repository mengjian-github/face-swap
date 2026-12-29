-- Standard Shipsite sign-in sessions (written by lib/shipsite-auth.mjs and by
-- this Worker's own Google callback). token_hash is the SHA-256 hex of the
-- shipsite_session cookie token; expires_at is an ISO time.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE,
  user_sub TEXT,
  user_email TEXT,
  expires_at TEXT
);

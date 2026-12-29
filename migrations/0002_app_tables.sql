-- The site's own app tables. The platform auth kit writes shipsite_sessions in
-- exactly this shape (owner-accounts.md); the Worker's /api/auth/me, logout,
-- entitlement and usage lookups read these tables.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token ON shipsite_sessions (token_hash);

-- The site's legacy (direct Google client) session store; kept valid beside
-- shipsite_sessions so an existing pre-binding login keeps working.
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Entitlements and orders written by shared Stripe fulfillment.
CREATE TABLE IF NOT EXISTS pay_plans (
  email TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  cloud_swaps_limit INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pay_orders (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- Idempotency keys: dedupe by Stripe event id and by provider order + kind.
CREATE TABLE IF NOT EXISTS usage_counters (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cloud_swap_usage (
  email TEXT NOT NULL,
  month TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (email, month)
);

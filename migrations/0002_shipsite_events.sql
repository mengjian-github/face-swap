-- The site's measurement events (backend contract: POST /api/_site/events stored in D1).
-- Names the server records itself (checkout grants, refunds, trial settlement)
-- never come through this route; the browser helper may report everything else.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_name ON shipsite_events (name, occurred_at);

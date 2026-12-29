-- The contact form's messages (backend contract: POST /api/_site/contact stored in D1).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_contact_created ON shipsite_contact_messages (created_at);

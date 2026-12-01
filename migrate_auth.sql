-- Migration: email auth + per-user account isolation.
-- Safe to run on a DB initialized with schema.sql. Uses ADD COLUMN (no data loss).
-- Existing single-tenant data (account id=1 / agent SDR-1) is assigned to the
-- bootstrap demo user (id=1) so nothing is lost.

-- 1) Users
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  pwd_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  name TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 2) Add tenant column to account-related tables.
-- account already has id=1 row; keep id as account id, add user_id.
ALTER TABLE account ADD COLUMN user_id INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_user ON account(user_id);
UPDATE account SET user_id=1 WHERE id=1 AND user_id IS NULL;

ALTER TABLE agents ADD COLUMN user_id INTEGER;
UPDATE agents SET user_id=1 WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_agents_user ON agents(user_id);

ALTER TABLE point_logs ADD COLUMN user_id INTEGER;
UPDATE point_logs SET user_id=1 WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_point_logs_user ON point_logs(user_id);

ALTER TABLE webhook_events ADD COLUMN user_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_webhook_user ON webhook_events(user_id);

-- 3) Per-user "which leads were mined by which agent" already tracked by agent_id,
--    and agents now carry user_id, so agent_leads needs no schema change.

-- 4) Bootstrap demo user owns legacy row id=1. Password hash is a random string
--    nobody can log in with; it exists only to preserve legacy data ownership.
INSERT OR IGNORE INTO users(id, email, pwd_hash, salt, name, created_at)
VALUES (1, 'demo@leadscope.local', '!disabled!', '!disabled!', 'Legacy Demo', CURRENT_TIMESTAMP);

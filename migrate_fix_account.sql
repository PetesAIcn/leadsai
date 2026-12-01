-- Fix: CHECK (id = 1) left over from the legacy single-tenant schema blocked
-- new user registration (INSERT INTO account(user_id, ...) gets id=2 → CHECK fail).
-- Rebuild account WITHOUT the CHECK constraint, keep id=1 data, and repair any
-- half-registered users (users row exists, account missing).
-- Safe to re-run.

-- 1) Snapshot into a new table with the corrected definition.
CREATE TABLE IF NOT EXISTS account_fixed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  points INTEGER DEFAULT 100,
  has_recharged INTEGER DEFAULT 0,
  paused INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 2) Copy existing rows (id=1 legacy demo row preserved).
INSERT OR IGNORE INTO account_fixed(id, user_id, points, has_recharged, paused, created_at)
SELECT id, user_id, points, has_recharged, paused, created_at FROM account;

-- 3) Swap tables.
DROP TABLE account;
ALTER TABLE account_fixed RENAME TO account;
CREATE UNIQUE INDEX IF NOT EXISTS idx_account_user ON account(user_id);

-- 4) Repair half-registered users: give every user without an account a fresh
--    100-credit account + welcome log + default worker (mirrors createUser()).
INSERT INTO account(user_id, points, has_recharged, paused)
SELECT u.id, 100, 0, 0 FROM users u
WHERE NOT EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id);

INSERT INTO point_logs(user_id, title, delta, balance)
SELECT u.id, 'Welcome credits', '+100', 100 FROM users u
WHERE NOT EXISTS (SELECT 1 FROM point_logs p WHERE p.user_id = u.id);

INSERT INTO agents(user_id, name, profile, status)
SELECT u.id, 'SDR-1', '{"keywords":["food","beverage","retail","packaging","logistics"],"countries":["DEU","FRA","GBR","USA","NLD","ESP","ITA"]}', 'running'
FROM users u
WHERE NOT EXISTS (SELECT 1 FROM agents a WHERE a.user_id = u.id);

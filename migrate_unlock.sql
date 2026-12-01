-- Per-user contact unlock tracking. Safe to re-run.
-- First 10 unlocked contacts per user are free; each additional one costs 1 credit.
CREATE TABLE IF NOT EXISTS unlocked_contacts (
  user_id INTEGER NOT NULL,
  lead_id INTEGER NOT NULL,
  charged INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, lead_id)
);
CREATE INDEX IF NOT EXISTS idx_unlock_user ON unlocked_contacts(user_id);

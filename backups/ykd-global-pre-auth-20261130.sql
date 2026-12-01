PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  co TEXT NOT NULL,
  region TEXT DEFAULT '',
  country TEXT DEFAULT '',
  agent TEXT DEFAULT '',
  signal TEXT DEFAULT '',
  date TEXT DEFAULT '',
  intent_url TEXT DEFAULT '',
  snippet TEXT DEFAULT '',
  source_name TEXT DEFAULT '',
  classification TEXT DEFAULT 'neutral',
  class_quality INTEGER DEFAULT 1,
  score INTEGER DEFAULT 70,
  tier TEXT DEFAULT 'actionable',
  cred TEXT DEFAULT 'high',
  lat REAL,
  lon REAL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(co, intent_url)
);
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  type TEXT DEFAULT '',
  value TEXT DEFAULT '',
  src TEXT DEFAULT '',
  lv TEXT DEFAULT 'high',
  status TEXT DEFAULT 'verified',
  method TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  profile TEXT DEFAULT '{}',
  status TEXT DEFAULT 'running',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "agents" ("id","name","profile","status","created_at") VALUES(1,'SDR-1','{"keywords":["food","beverage","retail","packaging","logistics"],"countries":["DEU","FRA","GBR","USA","NLD","ESP","ITA"]}','running','2026-11-30 05:30:55');
CREATE TABLE agent_leads (
  agent_id INTEGER NOT NULL,
  lead_id INTEGER NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (agent_id, lead_id)
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  points INTEGER DEFAULT 100,
  has_recharged INTEGER DEFAULT 0,
  paused INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "account" ("id","points","has_recharged","paused","created_at") VALUES(1,100,0,0,'2026-11-30 05:30:55');
CREATE TABLE point_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  delta TEXT NOT NULL,
  balance INTEGER NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "point_logs" ("id","title","delta","balance","created_at") VALUES(1,'Welcome credits','+100',100,'2026-11-30 05:30:55');
CREATE TABLE webhook_events (
  event_key TEXT PRIMARY KEY,
  event_type TEXT,
  event_id TEXT,
  credits INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('agents',1);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('point_logs',1);
CREATE INDEX idx_leads_class ON leads(classification, class_quality DESC);
CREATE INDEX idx_leads_date ON leads(date DESC);
CREATE INDEX idx_leads_source ON leads(source_name);
CREATE INDEX idx_contacts_lead ON contacts(lead_id);

// Per-user pipeline stage for a lead (New / Contacted / Qualified / Won).
// Stored server-side so it follows the account across devices and can be
// managed from the contact book. Table is created lazily (no migration step).
const STAGES = ['New', 'Contacted', 'Qualified', 'Won'];

let ensured = false;
async function ensure(db) {
  if (ensured) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS lead_stage (
       user_id INTEGER NOT NULL,
       lead_id INTEGER NOT NULL,
       stage TEXT DEFAULT 'New',
       updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (user_id, lead_id)
     )`
  ).run();
  ensured = true;
}

export function normalizeStage(v) {
  const s = String(v || '').trim();
  return STAGES.find(x => x.toLowerCase() === s.toLowerCase()) || null;
}
export { STAGES };
export { ensure as ensureStageTable };

export async function getStage(db, uid, leadId) {
  if (!uid) return 'New';
  await ensure(db);
  const r = await db.prepare('SELECT stage FROM lead_stage WHERE user_id=? AND lead_id=?')
    .bind(uid, leadId).first();
  return r?.stage || 'New';
}

export async function setStage(db, uid, leadId, stage) {
  await ensure(db);
  await db.prepare(
    `INSERT INTO lead_stage (user_id, lead_id, stage, updated_at)
     VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, lead_id) DO UPDATE SET stage=excluded.stage, updated_at=CURRENT_TIMESTAMP`
  ).bind(uid, leadId, stage).run();
  return stage;
}

export async function stagesFor(db, uid, ids) {
  const map = new Map();
  if (!uid || !ids.length) return map;
  await ensure(db);
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const ph = part.map(() => '?').join(',');
    const res = await db.prepare(
      `SELECT lead_id, stage FROM lead_stage WHERE user_id=? AND lead_id IN (${ph})`
    ).bind(uid, ...part).all();
    (res.results || []).forEach(r => map.set(r.lead_id, r.stage));
  }
  return map;
}

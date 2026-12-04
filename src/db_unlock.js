// Contact unlock layer. Lead metadata stays public; contact details are gated.
// Every reveal costs 1 credit. A new account is seeded with 10 welcome credits,
// which is exactly what covers the first 10 reveals — there is no separate free
// quota, so the "first 10 free" promise and the welcome balance cannot drift.
// A lead mined by a user's worker is exclusively unlockable by that owner for
// EXCLUSIVE_DAYS days; other users are locked out during the window.

export const FREE_UNLOCKS = 0;
export const EXCLUSIVE_DAYS = 7;

// A worker costs 10 credits, so hiring one includes 10 unlocks: the first ten
// reveals after a hire are free, and only after that does the balance start
// paying again. Stored in the generic settings table as "total|used" per user,
// so no schema change is needed.
const bonusKey = (uid) => `bonus_unlocks_${uid}`;

export async function bonusState(db, uid) {
  try {
    const r = await db.prepare('SELECT v FROM settings WHERE k=?').bind(bonusKey(uid)).first();
    if (!r || !r.v) return { total: 0, used: 0, left: 0 };
    const parts = String(r.v).split('|');
    const total = parseInt(parts[0], 10) || 0;
    const used = parseInt(parts[1], 10) || 0;
    return { total, used, left: Math.max(0, total - used) };
  } catch { return { total: 0, used: 0, left: 0 }; }
}

// Stacking hires stack the unlocks (two workers = 20 free reveals).
export async function grantHireBonus(db, uid, n = 10) {
  const s = await bonusState(db, uid);
  const v = `${s.total + n}|${s.used}`;
  await db.prepare(
    'INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'
  ).bind(bonusKey(uid), v).run();
  return bonusState(db, uid);
}

// Map of lead_id -> primary contact for a batch of rows, but ONLY for leads the
// user has unlocked. Never leaks contact values for locked leads. Also attaches
// worker-exclusivity metadata so the UI can explain why a lead is locked.
export async function decorateLeads(db, uid, leads) {
  if (!leads.length) return leads;
  const [unlocked, exclusive] = await Promise.all([
    unlockedIdsFor(db, uid, leads.map(l => l.id)),
    exclusiveInfoFor(db, uid, leads.map(l => l.id)),
  ]);
  return leads.map(l => {
    const ok = unlocked.has(l.id);
    const row = { ...l };
    if (!ok) {
      row.primary_contact = null;
      row.contact_count = 0;
    }
    row.unlocked = ok;
    const ex = exclusive.get(l.id) || {};
    row.exclusiveMine = !!ex.mineDaysLeft;
    row.exclusiveDaysLeft = ex.mineDaysLeft || 0;
    row.exclusiveByOther = !!ex.otherDaysLeft;
    row.otherDaysLeft = ex.otherDaysLeft || 0;
    return row;
  });
}

async function unlockedIdsFor(db, uid, ids) {
  if (!uid || !ids.length) return new Set();
  const set = new Set();
  // D1 bound params are limited; chunk the query.
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const ph = part.map(() => '?').join(',');
    const res = await db.prepare(
      `SELECT lead_id FROM unlocked_contacts WHERE user_id=? AND lead_id IN (${ph})`
    ).bind(uid, ...part).all();
    (res.results || []).forEach(r => set.add(r.lead_id));
  }
  return set;
}

// For each lead, list the users who own it through a worker inside the
// exclusive window, with the days left for each. Chunked for D1 param limits.
export async function exclusiveInfoFor(db, uid, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const now = Date.now();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const ph = part.map(() => '?').join(',');
    const res = await db.prepare(
      `SELECT al.lead_id, a.user_id, MAX(al.created_at) AS latest
       FROM agent_leads al JOIN agents a ON a.id = al.agent_id
       WHERE al.lead_id IN (${ph})
         AND al.created_at > datetime('now', '-${EXCLUSIVE_DAYS} days')
       GROUP BY al.lead_id, a.user_id`
    ).bind(...part).all();
    for (const r of (res.results || [])) {
      const days = daysLeft(r.latest, now);
      if (days <= 0) continue;
      const e = map.get(r.lead_id) || {};
      if (uid != null && r.user_id === uid) {
        e.mineDaysLeft = Math.max(e.mineDaysLeft || 0, days);
      } else {
        e.otherDaysLeft = Math.max(e.otherDaysLeft || 0, days);
      }
      map.set(r.lead_id, e);
    }
  }
  return map;
}

// Owners (and remaining days) for one lead inside the exclusive window.
export async function exclusiveOwnersFor(db, leadId) {
  const now = Date.now();
  const res = await db.prepare(
    `SELECT a.user_id, MAX(al.created_at) AS latest
     FROM agent_leads al JOIN agents a ON a.id = al.agent_id
     WHERE al.lead_id = ?
       AND al.created_at > datetime('now', '-${EXCLUSIVE_DAYS} days')
     GROUP BY a.user_id`
  ).bind(leadId).all();
  return (res.results || [])
    .map(r => ({ user_id: r.user_id, daysLeft: daysLeft(r.latest, now) }))
    .filter(x => x.daysLeft > 0);
}

function daysLeft(createdAt, now) {
  // Stored as "YYYY-MM-DD HH:MM:SS" UTC by SQLite CURRENT_TIMESTAMP.
  const t = Date.parse(String(createdAt || '').replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return 0;
  const ms = EXCLUSIVE_DAYS * 86400000 - (now - t);
  return ms <= 0 ? 0 : Math.ceil(ms / 86400000);
}

export async function isUnlocked(db, uid, leadId) {
  if (!uid) return false;
  const r = await db.prepare(
    'SELECT 1 FROM unlocked_contacts WHERE user_id=? AND lead_id=?'
  ).bind(uid, leadId).first();
  return !!r;
}

// Unlock one lead's contacts. Idempotent: returns existing state if already unlocked.
// Enforces worker exclusivity first, then charges 1 credit per reveal.
// Returns { ok, creditsCharged, points, already } or { ok:false, error, points }.
export async function unlockLead(db, uid, leadId) {
  leadId = parseInt(leadId, 10);
  if (!Number.isFinite(leadId)) return { ok: false, error: 'invalid lead id' };

  const existing = await db.prepare(
    'SELECT charged FROM unlocked_contacts WHERE user_id=? AND lead_id=?'
  ).bind(uid, leadId).first();
  if (existing) {
    const a = await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first();
    return { ok: true, already: true, creditsCharged: 0, points: a?.points ?? 0 };
  }

  // Worker exclusivity: if anyone owns this lead and the viewer is not one of
  // them, refuse the unlock. Previously unlocked leads stay unlocked (above).
  const owners = await exclusiveOwnersFor(db, leadId);
  if (owners.length && !owners.some(o => o.user_id === uid)) {
    const a = await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first();
    const left = Math.max(...owners.map(o => o.daysLeft));
    return {
      ok: false,
      error: `Reserved by another worker · ${left} day${left > 1 ? 's' : ''} left`,
      points: a?.points ?? 0,
    };
  }

  // Every reveal is charged, except the free reveals bundled with a hire: a
  // 10-credit worker brings 10 unlocks, so those leads never cost again.
  const used = await db.prepare(
    'SELECT COUNT(*) c FROM unlocked_contacts WHERE user_id=?'
  ).bind(uid).first();
  const usedCount = used?.c || 0;
  const shouldCharge = usedCount >= FREE_UNLOCKS;
  const bonus = await bonusState(db, uid);
  const useBonus = bonus.left > 0;

  // Compute the resulting balance once, then commit deduction + unlock row + log
  // in a single batch so credits can never be charged without the unlock.
  const acct = await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first();
  if (!useBonus && shouldCharge && (acct?.points ?? 0) < 1) {
    return { ok: false, error: 'Insufficient credits (need 1)', points: acct?.points ?? 0 };
  }
  const creditsCharged = (shouldCharge && !useBonus) ? 1 : 0;
  const newPoints = (acct?.points ?? 0) - creditsCharged;

  const ops = [
    db.prepare(
      'INSERT OR IGNORE INTO unlocked_contacts(user_id,lead_id,charged) VALUES(?,?,?)'
    ).bind(uid, leadId, creditsCharged),
  ];
  if (creditsCharged) {
    ops.push(db.prepare('UPDATE account SET points=? WHERE user_id=?').bind(newPoints, uid));
    ops.push(db.prepare(
      `INSERT INTO point_logs(user_id,title,delta,balance) VALUES(?,'Unlock contact','-1',?)`
    ).bind(uid, newPoints));
  }
  if (useBonus) {
    ops.push(db.prepare(
      'INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'
    ).bind(bonusKey(uid), `${bonus.total}|${bonus.used + 1}`));
  }
  await db.batch(ops);
  return {
    ok: true, already: false, creditsCharged, points: newPoints,
    usedBonus: useBonus, bonusLeft: Math.max(0, bonus.left - (useBonus ? 1 : 0)),
  };
}

// List the leads a user has already unlocked (contacts included).
// Unlock once, keep forever — so this is the user's own contact book.
export async function listUnlockedLeads(db, uid, opts = {}) {
  const limit = Math.min(Math.max(parseInt(opts.limit, 10) || 40, 1), 200);
  const offset = Math.max(parseInt(opts.offset, 10) || 0, 0);
  const q = String(opts.q || '').trim();

  const conds = ['uc.user_id = ?'];
  const args = [uid];
  if (q) {
    const like = '%' + q + '%';
    conds.push('(l.co LIKE ? OR l.region LIKE ? OR l.country LIKE ? OR l.signal LIKE ? OR l.source_name LIKE ?)');
    args.push(like, like, like, like, like);
  }
  const where = conds.join(' AND ');

  const totalRow = await db.prepare(
    `SELECT COUNT(*) AS c FROM unlocked_contacts uc JOIN leads l ON l.id = uc.lead_id WHERE ${where}`
  ).bind(...args).first();
  const total = totalRow?.c || 0;

  const res = await db.prepare(
    `SELECT l.*, uc.created_at AS unlocked_at, uc.charged,
       (SELECT c.value FROM contacts c WHERE c.lead_id = l.id AND c.type IN ('Phone','Mobile','Email') LIMIT 1) AS primary_contact,
       (SELECT COUNT(*) FROM contacts c WHERE c.lead_id = l.id) AS contact_count
     FROM unlocked_contacts uc JOIN leads l ON l.id = uc.lead_id
     WHERE ${where}
     ORDER BY uc.created_at DESC, uc.lead_id DESC
     LIMIT ? OFFSET ?`
  ).bind(...args, limit, offset).all();

  const rows = res.results || [];
  if (rows.length) {
    const ids = rows.map(r => r.id);
    const ph = ids.map(() => '?').join(',');
    const cs = await db.prepare(
      `SELECT lead_id, type, value, src, status FROM contacts WHERE lead_id IN (${ph}) ORDER BY lead_id, id`
    ).bind(...ids).all();
    const byLead = new Map();
    for (const c of (cs.results || [])) {
      if (!byLead.has(c.lead_id)) byLead.set(c.lead_id, []);
      byLead.get(c.lead_id).push(c);
    }
    for (const r of rows) {
      r.contacts = byLead.get(r.id) || [];
      r.unlocked = true;
    }
  }

  const used = await db.prepare(
    'SELECT COUNT(*) AS c FROM unlocked_contacts WHERE user_id = ?'
  ).bind(uid).first();

  const bonus = await bonusState(db, uid);
  return { leads: rows, total, limit, offset, used: used?.c || 0, freeUnlocks: FREE_UNLOCKS, bonus };
}

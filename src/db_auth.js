// Auth-aware data layer. Lead pool is globally shared; account/workers/ledger
// are scoped by user_id. No data is duplicated — only the "who mined what" and
// credit state are per tenant.

import { classify } from './classify.js';
import { hashPassword, normalizeEmail } from './auth.js';
import { normCountry } from './utils.js';
import { bonusState } from './db_unlock.js';

// ---- Users ----------------------------------------------------------------
export async function createUser(db, { email, password, name = '' }) {
  email = normalizeEmail(email);
  const { salt, hash } = await hashPassword(password);
  const r = await db.prepare(
    'INSERT INTO users(email, pwd_hash, salt, name) VALUES(?,?,?,?)'
  ).bind(email, hash, salt, String(name || '').slice(0, 80)).run();
  const uid = r?.meta?.last_row_id;
  if (!uid) throw new Error('failed to create user');
  // New user gets a welcome account (10 credits — exactly the first 10 contact
  // unlocks). No worker is pre-hired —
  // users create their own workers through the "Hire a digital worker" form.
  await db.prepare(
    'INSERT INTO account(user_id, points, has_recharged, paused) VALUES(?,10,0,0)'
  ).bind(uid).run();
  await db.prepare(
    "INSERT INTO point_logs(user_id, title, delta, balance) VALUES(?,'Welcome credits','+10',10)"
  ).bind(uid).run();
  return { id: uid, email };
}

export async function findUserByEmail(db, email) {
  return await db.prepare(
    'SELECT id, email, pwd_hash, salt, name, created_at FROM users WHERE email=?'
  ).bind(normalizeEmail(email)).first() || null;
}

export async function findUserById(db, id) {
  return await db.prepare(
    'SELECT id, email, name, created_at FROM users WHERE id=?'
  ).bind(id).first() || null;
}

// ---- Account (per user) ----------------------------------------------------
export async function getAccount(db, uid) {
  let a = await db.prepare('SELECT * FROM account WHERE user_id=?').bind(uid).first();
  if (!a) {
    await db.prepare(
      'INSERT OR IGNORE INTO account(user_id, points) VALUES(?,10)'
    ).bind(uid).run();
    a = await db.prepare('SELECT * FROM account WHERE user_id=?').bind(uid).first();
  }
  const logs = await db.prepare(
    'SELECT title,delta,balance,created_at FROM point_logs WHERE user_id=? ORDER BY id DESC LIMIT 100'
  ).bind(uid).all();
  const agentCount = await db.prepare(
    'SELECT COUNT(*) c FROM agents WHERE user_id=?'
  ).bind(uid).first();
  const bonus = await bonusState(db, uid);
  return {
    points: a?.points ?? 0,
    bonus,
    hasRecharged: !!a?.has_recharged,
    paused: !!a?.paused,
    dailyCost: (agentCount?.c || 0) * 10,
    logs: (logs.results || []).map(r => ({
      title: r.title, delta: r.delta, balance: r.balance, time: r.created_at,
    })),
  };
}

export async function chargeCredits(db, uid, amount, title) {
  amount = Math.max(0, parseInt(amount, 10) || 0);
  const cur = await db.prepare(
    'UPDATE account SET points=points-? WHERE user_id=? AND points>=?'
  ).bind(amount, uid, amount).run();
  if ((cur?.meta?.changes ?? 0) !== 1) {
    const a = await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first();
    return { ok: false, points: a?.points ?? 0 };
  }
  const a = await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first();
  await db.prepare(
    'INSERT INTO point_logs(user_id,title,delta,balance) VALUES(?,?,?,?)'
  ).bind(uid, title, '-' + amount, a?.points ?? 0).run();
  return { ok: true, points: a?.points ?? 0 };
}

export async function rechargeCredits(db, uid, amount, title) {
  amount = Math.max(1, parseInt(amount, 10) || 0);
  await db.prepare(
    'UPDATE account SET points=points+?, has_recharged=1, paused=0 WHERE user_id=?'
  ).bind(amount, uid).run();
  const a = await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first();
  await db.prepare(
    'INSERT INTO point_logs(user_id,title,delta,balance) VALUES(?,?,?,?)'
  ).bind(uid, title, '+' + amount, a?.points ?? 0).run();
  return { ok: true, points: a?.points ?? 0 };
}

// Idempotent webhook top-up. Resolve user by email from checkout metadata.
export async function applyWebhookTopUp(db, { eventKey, eventType, eventId, credits, email }) {
  const gate = await db.prepare(`
    INSERT OR IGNORE INTO webhook_events(event_key,event_type,event_id,credits)
    VALUES(?,?,?,?)
  `).bind(eventKey, eventType, eventId, credits).run();
  if ((gate?.meta?.changes ?? 0) === 0) {
    return { ok: true, credited: false, points: null };
  }
  let uid = null;
  const em = normalizeEmail(email);
  if (em) {
    const u = await db.prepare('SELECT id FROM users WHERE email=?').bind(em).first();
    uid = u?.id || null;
  }
  if (uid) {
    await db.prepare(
      'UPDATE account SET points=points+?, has_recharged=1, paused=0 WHERE user_id=?'
    ).bind(credits, uid).run();
  } else {
    // Unknown buyer: fall back to legacy account so money is never silently lost.
    await db.prepare(
      'UPDATE account SET points=points+?, has_recharged=1, paused=0 WHERE id=1'
    ).bind(credits).run();
  }
  const a = uid
    ? await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first()
    : await db.prepare('SELECT points FROM account WHERE id=1').first();
  await db.prepare(
    'INSERT INTO point_logs(user_id,title,delta,balance) VALUES(?,?,?,?)'
  ).bind(uid, 'Credit top-up · ' + String(eventType || 'order.completed'),
    '+' + credits, a?.points ?? 0).run();
  // Persist user_id on the webhook row for audit.
  if (uid) {
    await db.prepare('UPDATE webhook_events SET user_id=? WHERE event_key=?').bind(uid, eventKey).run();
  }
  return { ok: true, credited: true, points: a?.points ?? 0, userId: uid };
}

// Refund clawback. A refunded payment must also take back the credits it
// granted, otherwise buying, spending and refunding is free credits. Waffo
// sends `refund.succeeded` with the original paymentId, the refunded amount and
// the original amount, so a partial refund takes back only its share.
export async function applyRefundClawback(db, {
  eventKey, eventType, eventId, paymentId,
  refundedAmount, originalAmount, creditsHint,
}) {
  const gate = await db.prepare(
    'INSERT OR IGNORE INTO webhook_events(event_key,event_type,event_id,credits) VALUES(?,?,?,0)'
  ).bind(eventKey, eventType, eventId).run();
  if ((gate?.meta?.changes ?? 0) === 0) {
    return { ok: true, already: true, deducted: 0, points: null };
  }

  // The original top-up row carries both the credits granted and the user_id,
  // so a refund lands on the same account even if the email changes later.
  let original = 0;
  let uid = null;
  if (paymentId) {
    const row = await db.prepare(
      "SELECT credits, user_id FROM webhook_events WHERE event_type='order.completed' AND event_id=?"
    ).bind(String(paymentId)).first();
    if (row) { original = Math.max(0, parseInt(row.credits, 10) || 0); uid = row.user_id || null; }
  }
  if (!original && creditsHint) original = Math.max(0, parseInt(creditsHint, 10) || 0);
  if (!original) {
    await db.prepare(
      "INSERT INTO point_logs(user_id,title,delta,balance) VALUES(?,?,?,?)"
    ).bind(uid, 'Refund · no matching top-up (' + String(paymentId || eventId) + ')', '0', null).run()
      .catch(() => {});
    return { ok: true, deducted: 0, points: null, note: 'no matching top-up' };
  }

  const refunded = parseFloat(refundedAmount);
  const charged = parseFloat(originalAmount);
  const ratio = (Number.isFinite(refunded) && Number.isFinite(charged) && charged > 0)
    ? Math.min(1, Math.max(0, refunded / charged))
    : 1;
  const want = Math.round(original * ratio);

  // Repeated partial refunds must never take back more than the order granted.
  const key = 'refunded_' + String(paymentId || eventId);
  const prev = await db.prepare('SELECT v FROM settings WHERE k=?').bind(key).first();
  const already = Math.max(0, parseInt(prev?.v || '0', 10) || 0);
  const deduct = Math.max(0, Math.min(want, original - already));
  if (!deduct) {
    return { ok: true, deducted: 0, points: null, note: 'already clawed back' };
  }

  const target = uid
    ? await db.prepare('SELECT points FROM account WHERE user_id=?').bind(uid).first()
    : await db.prepare('SELECT points FROM account WHERE id=1').first();
  const balance = (target?.points ?? 0) - deduct;

  const ops = [
    db.prepare(
      'UPDATE account SET points=? WHERE ' + (uid ? 'user_id=?' : 'id=1')
    ).bind(...(uid ? [balance, uid] : [balance])),
    db.prepare(
      'INSERT INTO point_logs(user_id,title,delta,balance) VALUES(?,?,?,?)'
    ).bind(uid, 'Refund clawback · ' + String(eventType || 'refund'), '-' + deduct, balance),
    db.prepare(
      'INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'
    ).bind(key, String(already + deduct)),
    db.prepare('UPDATE webhook_events SET credits=?, user_id=? WHERE event_key=?')
      .bind(-deduct, uid, eventKey),
  ];
  await db.batch(ops);
  return { ok: true, deducted: deduct, points: balance, userId: uid };
}

// ---- Workers (per user) ----------------------------------------------------
export async function listAgents(db, uid) {
  const rows = await db.prepare(`
    SELECT a.*, (SELECT COUNT(*) FROM agent_leads al WHERE al.agent_id=a.id) AS lead_count
    FROM agents a WHERE a.user_id=? ORDER BY a.id
  `).bind(uid).all();
  return rows.results || [];
}

export async function createAgent(db, uid, name, profile) {
  const r = await db.prepare(
    'INSERT INTO agents(user_id,name,profile,status) VALUES(?,?,?,?)'
  ).bind(uid, String(name || '').slice(0, 80) || 'Digital worker',
    JSON.stringify(profile || {}), 'running').run();
  return r?.meta?.last_row_id ?? null;
}

// Re-targeting costs nothing: the worker already existed, only its filter moved.
// Left untouched are the columns that track mining history.
export async function updateAgentProfile(db, uid, id, profile) {
  const row = await db.prepare('SELECT id FROM agents WHERE id=? AND user_id=?')
    .bind(id, uid).first();
  if (!row) return false;
  const keywords = (profile?.keywords || []).map(k => String(k || '').trim().slice(0, 40)).filter(Boolean).slice(0, 12);
  const countries = (profile?.countries || []).map(c => String(c || '').trim().toUpperCase()).filter(Boolean).slice(0, 12);
  await db.prepare('UPDATE agents SET profile=? WHERE id=? AND user_id=?')
    .bind(JSON.stringify({ keywords, countries }), id, uid).run();
  return true;
}

export async function fireAgent(db, uid, id) {
  // Only delete workers owned by this user.
  const row = await db.prepare('SELECT id FROM agents WHERE id=? AND user_id=?')
    .bind(id, uid).first();
  if (!row) return false;
  await db.prepare('DELETE FROM agent_leads WHERE agent_id=?').bind(id).run();
  await db.prepare('DELETE FROM agents WHERE id=? AND user_id=?').bind(id, uid).run();
  return true;
}

// Dry run: how many leads would this profile mine right now, plus per-keyword
// diagnostics, without touching credits or agent_leads.
export async function previewAgentMatch(db, profile) {
  const { matchProfile, countKeywords } = await import('./classify.js');
  const rows = await db.prepare(`
    SELECT id, co, country, region, signal, snippet, source_name, date, classification
    FROM leads
    WHERE COALESCE(co,'')<>'' AND class_quality>0
    ORDER BY class_quality DESC, date DESC, id DESC LIMIT 3000
  `).all();
  const all = rows.results || [];
  const poolCountries = {};
  for (const L of all) {
    const c = normCountry(L.country);
    if (c) poolCountries[c] = (poolCountries[c] || 0) + 1;
  }
  let hits = 0;
  const sample = [];
  for (const L of all) {
    if (!matchProfile(L, profile)) continue;
    hits += 1;
    if (sample.length < 3) sample.push({ id: L.id, co: L.co, country: normCountry(L.country), snippet: L.snippet });
  }
  return {
    hits,
    sample,
    pool: all.length,
    poolCountries,
    keywords: countKeywords(all, (profile && profile.keywords) || []),
  };
}

export async function mineLeads(db, uid, agentId, need = 20) {
  const row = await db.prepare(
    'SELECT profile FROM agents WHERE id=? AND user_id=?'
  ).bind(agentId, uid).first();
  if (!row) return -1;
  let profile = {};
  try { profile = JSON.parse(row.profile || '{}'); } catch { profile = {}; }
  const { matchProfile } = await import('./classify.js');
  const candidates = await db.prepare(`
    SELECT * FROM leads
    WHERE COALESCE(co,'')<>'' AND class_quality>0
    ORDER BY class_quality DESC, date DESC, id DESC LIMIT 3000
  `).all();
  let added = 0;
  for (const L of candidates.results || []) {
    if (added >= need) break;
    if (!matchProfile(L, profile)) continue;
    const r = await db.prepare(`
      INSERT OR IGNORE INTO agent_leads(agent_id, lead_id) VALUES(?,?)
    `).bind(agentId, L.id).run();
    if ((r?.meta?.changes ?? 0) > 0) added += 1;
  }
  return added;
}

// ---- Shared pool (public reads) -------------------------------------------
export { saveLeads, listLeads, getLead, stats, setSetting, getSetting } from './db.js';

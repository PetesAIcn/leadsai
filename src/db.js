// D1 data layer. Lead writes are idempotent on (co, intent_url).

import { classify } from './classify.js';

// ---- Credit account -------------------------------------------------------
export async function getAccount(db) {
  let a = await db.prepare('SELECT * FROM account WHERE id=1').first();
  if (!a) {
    await db.prepare('INSERT OR IGNORE INTO account(id,points) VALUES(1,10)').run();
    a = await db.prepare('SELECT * FROM account WHERE id=1').first();
  }
  const logs = await db.prepare(
    'SELECT title,delta,balance,created_at FROM point_logs ORDER BY id DESC LIMIT 100'
  ).all();
  const agentCount = await db.prepare('SELECT COUNT(*) c FROM agents').first();
  return {
    points: a?.points ?? 0,
    hasRecharged: !!a?.has_recharged,
    paused: !!a?.paused,
    dailyCost: (agentCount?.c || 0) * 10,
    logs: (logs.results || []).map(r => ({
      title: r.title, delta: r.delta, balance: r.balance, time: r.created_at,
    })),
  };
}

// Atomic charge: only succeeds when balance >= amount. Returns {ok, points}.
export async function chargeCredits(db, amount, title) {
  amount = Math.max(0, parseInt(amount, 10) || 0);
  const cur = await db.prepare('UPDATE account SET points=points-? WHERE id=1 AND points>=?')
    .bind(amount, amount).run();
  if ((cur?.meta?.changes ?? 0) !== 1) {
    const a = await db.prepare('SELECT points FROM account WHERE id=1').first();
    return { ok: false, points: a?.points ?? 0 };
  }
  const a = await db.prepare('SELECT points FROM account WHERE id=1').first();
  await db.prepare('INSERT INTO point_logs(title,delta,balance) VALUES(?,?,?)')
    .bind(title, '-' + amount, a?.points ?? 0).run();
  return { ok: true, points: a?.points ?? 0 };
}

export async function rechargeCredits(db, amount, title) {
  amount = Math.max(1, parseInt(amount, 10) || 0);
  await db.prepare('UPDATE account SET points=points+?, has_recharged=1, paused=0 WHERE id=1')
    .bind(amount).run();
  const a = await db.prepare('SELECT points FROM account WHERE id=1').first();
  await db.prepare('INSERT INTO point_logs(title,delta,balance) VALUES(?,?,?)')
    .bind(title, '+' + amount, a?.points ?? 0).run();
  return { ok: true, points: a?.points ?? 0 };
}

export async function createAgent(db, name, profile) {
  const r = await db.prepare(
    'INSERT INTO agents(name,profile,status) VALUES(?,?,?)'
  ).bind(String(name || '').slice(0, 80) || 'Digital worker',
    JSON.stringify(profile || {}), 'running').run();
  return r?.meta?.last_row_id ?? null;
}

export async function fireAgent(db, id) {
  await db.prepare('DELETE FROM agent_leads WHERE agent_id=?').bind(id).run();
  await db.prepare('DELETE FROM agents WHERE id=?').bind(id).run();
}

// Idempotent webhook top-up: returns {ok, points, credited} where credited=false
// means this event was already processed (duplicate delivery).
export async function applyWebhookTopUp(db, eventKey, eventType, eventId, credits) {
  // INSERT OR IGNORE acts as the idempotency gate.
  const gate = await db.prepare(`
    INSERT OR IGNORE INTO webhook_events(event_key,event_type,event_id,credits)
    VALUES(?,?,?,?)
  `).bind(eventKey, eventType, eventId, credits).run();
  if ((gate?.meta?.changes ?? 0) === 0) {
    const a = await db.prepare('SELECT points FROM account WHERE id=1').first();
    return { ok: true, credited: false, points: a?.points ?? 0 };
  }
  await db.prepare(
    'UPDATE account SET points=points+?, has_recharged=1, paused=0 WHERE id=1'
  ).bind(credits).run();
  const a = await db.prepare('SELECT points FROM account WHERE id=1').first();
  await db.prepare('INSERT INTO point_logs(title,delta,balance) VALUES(?,?,?)')
    .bind('Credit top-up · ' + String(eventType || 'order.completed'),
      '+' + credits, a?.points ?? 0).run();
  return { ok: true, credited: true, points: a?.points ?? 0 };
}

export async function saveLeads(db, leads) {
  let added = 0;
  let contactCount = 0;
  for (const L of leads || []) {
    const co = String(L.co || '').trim();
    const url = String(L.intentUrl || L.intent_url || '').trim();
    if (!co) continue;
    const c = classify(L.source_name, L.signal, L.snippet);
    const res = await db.prepare(`
      INSERT OR IGNORE INTO leads
        (co, region, country, agent, signal, date, intent_url, snippet, source_name,
         classification, class_quality, score, tier, cred, lat, lon)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).bind(
      co, L.region || '', L.country || '', L.agent || '', L.signal || '',
      L.date || '', url, L.snippet || '', L.source_name || '',
      c.classification, c.class_quality, L.score ?? 70, L.tier || 'actionable',
      L.cred || 'high', L.lat ?? null, L.lon ?? null
    ).run();
    const changes = res?.meta?.changes ?? 0;
    // The lead already exists: still fill in contacts it was saved without, so
    // re-running a source repairs rows stored before a contact format change.
    if (!changes) {
      const list = (L.contacts || []).filter(ct => String(ct.value || '').trim());
      if (!list.length) continue;
      const row = await db.prepare(
        'SELECT id FROM leads WHERE intent_url=? LIMIT 1'
      ).bind(url).first();
      const lid0 = row?.id;
      if (lid0 == null) continue;
      const cnt = await db.prepare(
        'SELECT COUNT(*) c FROM contacts WHERE lead_id=?'
      ).bind(lid0).first();
      if ((cnt?.c || 0) > 0) continue;
      for (const ct of list) {
        await db.prepare(`
          INSERT INTO contacts (lead_id, type, value, src, lv, status, method)
          VALUES (?,?,?,?,?,?,?)
        `).bind(lid0, String(ct.type || '').trim(), String(ct.value || '').trim(),
          ct.src || '', ct.lv || 'high', ct.status || 'verified', ct.method || '').run();
        contactCount += 1;
      }
      continue;
    }
    added += 1;
    const lid = res?.meta?.last_row_id;
    if (lid == null) continue;
    for (const ct of L.contacts || []) {
      const type = String(ct.type || '').trim();
      const value = String(ct.value || '').trim();
      if (!value) continue;
      await db.prepare(`
        INSERT INTO contacts (lead_id, type, value, src, lv, status, method)
        VALUES (?,?,?,?,?,?,?)
      `).bind(lid, type, value, ct.src || '', ct.lv || 'high',
        ct.status || 'verified', ct.method || '').run();
      contactCount += 1;
    }
  }
  return { added, contacts: contactCount };
}

export async function listLeads(db, opts = {}) {
  const q = String(opts.q || '').trim();
  const country = String(opts.country || '').trim().toUpperCase();
  const cls = String(opts.classification || '').trim();
  const agentId = parseInt(opts.agentId, 10);
  const limit = Math.min(Math.max(parseInt(opts.limit || 40, 10) || 40, 1), 200);
  const offset = Math.max(parseInt(opts.offset || 0, 10) || 0, 0);

  const where = ['1=1'];
  const binds = [];
  if (Number.isFinite(agentId) && agentId > 0) {
    // Restrict to leads mined by this specific worker.
    where.push(`EXISTS (SELECT 1 FROM agent_leads al WHERE al.lead_id=l.id AND al.agent_id=?)`);
    binds.push(agentId);
  }
  if (q) {
    where.push(`(lower(l.co) LIKE ? OR lower(l.snippet) LIKE ?)`);
    binds.push(`%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`);
  }
  if (country) {
    where.push(`upper(l.country) LIKE ?`);
    binds.push(`%${country}%`);
  }
  if (cls) {
    where.push(`l.classification = ?`);
    binds.push(cls);
  }
  const rows = await db.prepare(`
    SELECT l.*,
      (SELECT COUNT(*) FROM contacts c WHERE c.lead_id=l.id) AS contact_count,
      (SELECT c.value FROM contacts c WHERE c.lead_id=l.id AND c.type IN ('Phone','Mobile','Email') LIMIT 1) AS primary_contact
    FROM leads l
    WHERE ${where.join(' AND ')}
    ORDER BY l.class_quality DESC, l.date DESC, l.id DESC
    LIMIT ? OFFSET ?
  `).bind(...binds, limit, offset).all();
  const totalRow = await db.prepare(
    `SELECT COUNT(*) c FROM leads l WHERE ${where.join(' AND ')}`
  ).bind(...binds).first();
  const total = totalRow?.c ?? 0;
  return { rows: rows.results || [], total, limit, offset };
}

export async function getLead(db, id) {
  const lead = await db.prepare('SELECT * FROM leads WHERE id=?').bind(id).first();
  if (!lead) return null;
  const cs = await db.prepare('SELECT * FROM contacts WHERE lead_id=? ORDER BY id').bind(id).all();
  const als = await db.prepare('SELECT agent_id FROM agent_leads WHERE lead_id=?').bind(id).all();
  return {
    ...lead,
    contacts: cs.results || [],
    agents: (als.results || []).map(r => r.agent_id),
  };
}

export async function stats(db) {
  const total = await db.prepare('SELECT COUNT(*) c FROM leads').first();
  const withPhone = await db.prepare(`
    SELECT COUNT(DISTINCT lead_id) c FROM contacts WHERE type IN ('Phone','Mobile')
  `).first();
  const byClass = await db.prepare(`
    SELECT classification, COUNT(*) c FROM leads GROUP BY classification
  `).all();
  const bySource = await db.prepare(`
    SELECT source_name, COUNT(*) c FROM leads GROUP BY source_name ORDER BY c DESC LIMIT 6
  `).all();
  const latest = await db.prepare(`
    SELECT MAX(date) d, MAX(created_at) t FROM leads
  `).first();
  return {
    total: total?.c || 0,
    withPhone: withPhone?.c || 0,
    byClass: Object.fromEntries((byClass.results || []).map(r => [r.classification, r.c])),
    bySource: bySource.results || [],
    latestDate: latest?.d || '',
    latestRun: latest?.t || '',
  };
}

export async function listAgents(db) {
  const rows = await db.prepare(`
    SELECT a.*, (SELECT COUNT(*) FROM agent_leads al WHERE al.agent_id=a.id) AS lead_count
    FROM agents a ORDER BY a.id
  `).all();
  return rows.results || [];
}

export async function mineLeads(db, agentId, need = 20) {
  const row = await db.prepare('SELECT profile FROM agents WHERE id=?').bind(agentId).first();
  if (!row) return 0;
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

export async function setSetting(db, key, value) {
  await db.prepare(`
    INSERT INTO settings(key,value) VALUES(?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value
  `).bind(key, String(value)).run();
}

export async function getSetting(db, key) {
  const r = await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
  return r?.value || '';
}

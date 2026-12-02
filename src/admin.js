// Admin console data layer: registered accounts + platform-level counters.
// Every function here must only be called AFTER the request passed the admin
// cookie check in src/index.js.

export async function adminStats(db) {
  const q = (sql, ...b) => db.prepare(sql).bind(...b).first();
  const [users, newUsers, recharged, activated, unlocks, paidUnlocks, agents, balance, sold] =
    await Promise.all([
      q('SELECT COUNT(*) c FROM users'),
      q("SELECT COUNT(*) c FROM users WHERE created_at >= datetime('now','-7 days')"),
      q('SELECT COUNT(*) c FROM account WHERE has_recharged=1'),
      q('SELECT COUNT(DISTINCT user_id) c FROM unlocked_contacts'),
      q('SELECT COUNT(*) c FROM unlocked_contacts'),
      q('SELECT COUNT(*) c FROM unlocked_contacts WHERE charged=1'),
      q('SELECT COUNT(*) c FROM agents'),
      q('SELECT COALESCE(SUM(points),0) c FROM account'),
      q('SELECT COALESCE(SUM(credits),0) c FROM webhook_events WHERE credits>0'),
    ]);
  return {
    users: users?.c || 0,
    newUsers7d: newUsers?.c || 0,
    recharged: recharged?.c || 0,
    activated: activated?.c || 0,
    unlocks: unlocks?.c || 0,
    paidUnlocks: paidUnlocks?.c || 0,
    agents: agents?.c || 0,
    creditBalance: balance?.c || 0,
    creditsSold: sold?.c || 0,
  };
}

export async function adminUsers(db, { q = '', limit = 50, offset = 0 } = {}) {
  const lim = Math.max(1, Math.min(200, parseInt(limit, 10) || 50));
  const off = Math.max(0, parseInt(offset, 10) || 0);
  const term = String(q || '').trim().slice(0, 80);
  const where = term ? 'WHERE u.email LIKE ? OR u.name LIKE ?' : '';
  const binds = term ? [`%${term}%`, `%${term}%`] : [];

  const total = await db
    .prepare(`SELECT COUNT(*) c FROM users u ${where}`)
    .bind(...binds)
    .first();

  const rows = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.created_at,
              COALESCE(a.points,0)   AS points,
              COALESCE(a.has_recharged,0) AS recharged,
              COALESCE(a.paused,0)   AS paused,
              (SELECT COUNT(*) FROM unlocked_contacts uc WHERE uc.user_id=u.id) AS unlocks,
              (SELECT COUNT(*) FROM unlocked_contacts uc WHERE uc.user_id=u.id AND uc.charged=1) AS paid_unlocks,
              (SELECT COUNT(*) FROM agents g WHERE g.user_id=u.id) AS agents,
              (SELECT MAX(pl.created_at) FROM point_logs pl WHERE pl.user_id=u.id) AS last_activity
         FROM users u
         LEFT JOIN account a ON a.user_id = u.id
         ${where}
        ORDER BY u.id DESC
        LIMIT ? OFFSET ?`
    )
    .bind(...binds, lim, off)
    .all();

  return { total: total?.c || 0, limit: lim, offset: off, users: rows.results || [] };
}

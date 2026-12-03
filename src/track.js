// Lightweight conversion tracking for the affiliate boards (xdcodes.leadsai.cc
// and the free-sample pages). Events arrive from navigator.sendBeacon as
// text/plain JSON, so the handler parses defensively. One row per event keeps
// the queries trivial; the table is created lazily.

const EVENTS = ['pv', 'copy', 'ad_show', 'cta'];
const ALLOWED_HOSTS = ['xdcodes.leadsai.cc', 'leadsai.cc', 'www.leadsai.cc'];

let ensured = false;
async function ensure(db) {
  if (ensured) return;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS xd_events (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       day TEXT NOT NULL,
       ts TEXT NOT NULL,
       event TEXT NOT NULL,
       code TEXT,
       slot TEXT,
       sid TEXT,
       host TEXT,
       lang TEXT,
       country TEXT,
       referer TEXT
     )`
  ).run();
  try {
    await db.prepare('CREATE INDEX IF NOT EXISTS xd_events_day ON xd_events(day)').run();
  } catch { /* index is optional */ }
  ensured = true;
}

function today(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export async function recordEvent(db, env, request, body) {
  const event = String(body.e || '').trim();
  if (!EVENTS.includes(event)) return false;

  const ref = request.headers.get('referer') || '';
  let host = '';
  try { host = new URL(ref).hostname; } catch { /* beacon may omit referer */ }
  if (host && !ALLOWED_HOSTS.includes(host)) return false;

  await ensure(db);
  const code = String(body.c || '').slice(0, 12).toUpperCase();
  const slot = String(body.s || '').slice(0, 24);
  const sid = String(body.u || '').slice(0, 40);
  const lang = String(body.l || '').slice(0, 8);
  const country = request.headers.get('cf-ipcountry') || '';
  const referer = ref.slice(0, 200);
  const path = String(body.p || '').slice(0, 120);
  const now = new Date();

  await db.prepare(
    `INSERT INTO xd_events (day, ts, event, code, slot, sid, host, lang, country, referer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(today(now), now.toISOString(), event, code, slot, sid, host || path, lang, country, referer).run();
  return true;
}

const one = (db, sql) => db.prepare(sql).first();

export async function xdSummary(db) {
  await ensure(db);
  const d0 = today();
  const d7 = today(new Date(Date.now() - 6 * 864e5));

  const [tPv, tUv, tCopy, tAd, tCta] = await Promise.all([
    one(db, `SELECT COUNT(*) c FROM xd_events WHERE day=? AND event='pv'`),
    one(db, `SELECT COUNT(DISTINCT sid) c FROM xd_events WHERE day=? AND event='pv'`),
    one(db, `SELECT COUNT(*) c FROM xd_events WHERE day=? AND event='copy'`),
    one(db, `SELECT COUNT(*) c FROM xd_events WHERE day=? AND event='ad_show'`),
    one(db, `SELECT COUNT(*) c FROM xd_events WHERE day=? AND event='cta'`),
  ]);

  const trend = await db.prepare(
    `SELECT day,
            SUM(CASE WHEN event='pv' THEN 1 ELSE 0 END) AS pv,
            SUM(CASE WHEN event='copy' THEN 1 ELSE 0 END) AS cp,
            SUM(CASE WHEN event='ad_show' THEN 1 ELSE 0 END) AS ad
       FROM xd_events WHERE day >= ? GROUP BY day ORDER BY day`
  ).bind(d7).all();

  const topCodes = await db.prepare(
    `SELECT code, COUNT(*) c FROM xd_events
      WHERE event='copy' AND day = ? AND code <> '' GROUP BY code ORDER BY c DESC LIMIT 8`
  ).bind(d0).all();

  const sources = await db.prepare(
    `SELECT referer, COUNT(*) c FROM xd_events
      WHERE event='pv' AND day >= ? AND referer <> '' GROUP BY referer ORDER BY c DESC LIMIT 8`
  ).bind(d7).all();

  return {
    today: {
      pv: tPv?.c || 0,
      uv: tUv?.c || 0,
      copy: tCopy?.c || 0,
      ad: tAd?.c || 0,
      cta: tCta?.c || 0,
    },
    trend: (trend?.results || []).map(r => ({ day: r.day, pv: r.pv || 0, copy: r.cp || 0, ad: r.ad || 0 })),
    topCodes: (topCodes?.results || []).map(r => ({ code: r.code, n: r.c })),
    sources: (sources?.results || []).map(r => ({ referer: r.referer, n: r.c })),
  };
}

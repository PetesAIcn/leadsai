// LeadsAI Worker — English edition of the ykd lead engine, fully on Cloudflare free tier.
// GET  /api/health, /api/stats, /api/leads, /api/leads/:id, /api/agents, /api/sources
// POST /api/scan?source=ted|greenhouse|remoteok|ashby
// POST /api/agents/:id/mine
// Cron: one dedicated source per trigger (see wrangler.toml).

import { expandKeywords } from './keywords.js';
import { expandCountries } from './countries.js';
import { jsonResponse, sourceForCron, CRON_GROUPS, SOURCES, today } from './utils.js';
import {
  saveLeads, listLeads, getLead, stats, setSetting, getSetting,
} from './db.js';
import {
  createUser, findUserByEmail, findUserById,
  getAccount, chargeCredits, applyWebhookTopUp,
  listAgents, createAgent, fireAgent, mineLeads, previewAgentMatch, updateAgentProfile, applyRefundClawback } from './db_auth.js';
import {
  normalizeEmail, validEmail, hashPassword, verifyPassword,
  signToken, userFromRequest,
} from './auth.js';
import { decorateLeads, isUnlocked, unlockLead, listUnlockedLeads, exclusiveInfoFor, FREE_UNLOCKS, EXCLUSIVE_DAYS, grantHireBonus, bonusState } from './db_unlock.js';
import { isAdmin } from './admin_auth.js';
import { sendVerifyCode, sendResetCode, mailConfigured } from './email.js';
import { issueCode, verifyCode } from './db_email_code.js';
import { verifyTurnstile } from './turnstile.js';
import { createCheckoutSession, verifyWebhook } from './waffo.js';
import { getStage, setStage, stagesFor, normalizeStage, ensureStageTable, STAGES } from './db_stage.js';
import { adminStats, adminUsers } from './admin.js';
import { grabTed } from './sources/ted.js';
import { grabGreenhouse } from './sources/greenhouse.js';
import { grabRemoteOk } from './sources/remoteok.js';
import { grabAshby } from './sources/ashby.js';
import { grabOsm, grabDirectory } from './sources/overpass.js';
import { grabCompaniesHouse } from './sources/companieshouse.js';

async function runSource(env, source, limit, keyword = '', opts = {}) {
  let result;
  switch (source) {
    case 'ted': result = await grabTed({ limit, keyword: keyword || '' }); break;
    case 'greenhouse': result = await grabGreenhouse({ limit }); break;
    case 'remoteok': result = await grabRemoteOk({ limit }); break;
    case 'ashby': result = await grabAshby({ limit }); break;
    case 'osm': result = await grabOsm(env.DB, { limit }); break;
    case 'registry': result = await grabDirectory(env.DB, { limit }); break;
    case 'ch': result = await grabCompaniesHouse(env.DB, env, { limit, page: opts.page }); break;
    default: throw new Error('unknown source: ' + source);
  }
  const saved = await saveLeads(env.DB, result.leads || []);
  const record = {
    at: new Date().toISOString(),
    date: today(),
    source,
    raw: result.raw ?? (result.leads || []).length,
    fetched: (result.leads || []).length,
    added: saved.added,
    contacts: saved.contacts,
    note: result.note || '',
  };
  await setSetting(env.DB, `last_run_${source}`, JSON.stringify(record));
  return record;
}

async function sourceStatus(db) {
  const out = [];
  for (const s of SOURCES) {
    let last = null;
    try {
      const raw = await getSetting(db, `last_run_${s}`);
      if (raw) last = JSON.parse(raw);
    } catch { /* ignore */ }
    out.push({ source: s, last });
  }
  return out;
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // ---- Email auth (AUTH_V1 + email verification) ---------------------------
  // Public: POST /api/auth/send-code, /api/auth/register, /api/auth/login
  // Authed: GET  /api/auth/me, POST /api/auth/logout

  // Step 1: send a 6-digit verification code to the email.
  if (path === '/api/auth/send-code' && method === 'POST') {
    if (!mailConfigured(env)) {
      return jsonResponse({ error: 'Email verification is not configured yet' }, 503);
    }
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const email = normalizeEmail(body.email);
    if (!validEmail(email)) return jsonResponse({ error: 'valid email is required' }, 400);
    const botCheck = await verifyTurnstile(
      env,
      body.cfTurnstile,
      request.headers.get('CF-Connecting-IP') || ''
    );
    if (!botCheck.ok) return jsonResponse({ error: botCheck.error }, 400);
    if (await findUserByEmail(env.DB, email)) {
      return jsonResponse({ error: 'an account with this email already exists' }, 409);
    }
    const issued = await issueCode(env.DB, env, email);
    if (!issued.ok) return jsonResponse({ error: issued.error }, 429);
    const sent = await sendVerifyCode(env, email, issued.code, Math.ceil(issued.expiresIn / 60));
    if (!sent.ok) return jsonResponse({ error: 'Failed to send email: ' + sent.error }, 502);
    return jsonResponse({ ok: true, expiresIn: issued.expiresIn });
  }

  // Password reset, step 1: mail a code to an existing account.
  // Always answers ok so the endpoint cannot be used to enumerate accounts.
  if (path === '/api/auth/forgot' && method === 'POST') {
    if (!mailConfigured(env)) {
      return jsonResponse({ error: 'Email verification is not configured yet' }, 503);
    }
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const email = normalizeEmail(body.email);
    if (!validEmail(email)) return jsonResponse({ error: 'valid email is required' }, 400);
    const botCheck = await verifyTurnstile(
      env,
      body.cfTurnstile,
      request.headers.get('CF-Connecting-IP') || ''
    );
    if (!botCheck.ok) return jsonResponse({ error: botCheck.error }, 400);
    const user = await findUserByEmail(env.DB, email);
    if (user && user.pwd_hash !== '!disabled!') {
      const issued = await issueCode(env.DB, env, email);
      if (issued.ok) {
        const sent = await sendResetCode(env, email, issued.code, Math.ceil(issued.expiresIn / 60));
        if (!sent.ok) return jsonResponse({ error: 'Failed to send email: ' + sent.error }, 502);
        return jsonResponse({ ok: true, sent: true, expiresIn: issued.expiresIn });
      }
    }
    return jsonResponse({ ok: true, sent: false });
  }

  // Password reset, step 2: verify the code, store the new password, sign in.
  if (path === '/api/auth/reset-password' && method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    if (!validEmail(email)) return jsonResponse({ error: 'valid email is required' }, 400);
    if (password.length < 8) return jsonResponse({ error: 'password must be at least 8 characters' }, 400);
    const code = String(body.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      return jsonResponse({ error: 'A 6-digit verification code is required' }, 400);
    }
    const user = await findUserByEmail(env.DB, email);
    if (!user || user.pwd_hash === '!disabled!') {
      // Same message as a wrong code: do not confirm whether the address exists.
      return jsonResponse({ error: 'Wrong code.' }, 400);
    }
    const checked = await verifyCode(env.DB, env, email, code);
    if (!checked.ok) return jsonResponse({ error: checked.error }, 400);
    const { salt, hash } = await hashPassword(password);
    await env.DB.prepare('UPDATE users SET pwd_hash=?, salt=? WHERE id=?')
      .bind(hash, salt, user.id).run();
    const token = await signToken(env, user);
    return jsonResponse({
      ok: true, token,
      user: { id: user.id, email: user.email, name: user.name },
    });
  }

  // Step 2: verify the code and create the account.
  if (path === '/api/auth/register' && method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    if (!validEmail(email)) return jsonResponse({ error: 'valid email is required' }, 400);
    if (password.length < 8) return jsonResponse({ error: 'password must be at least 8 characters' }, 400);
    const code = String(body.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
      return jsonResponse({ error: 'A 6-digit verification code is required' }, 400);
    }
    const botCheck = await verifyTurnstile(
      env,
      body.cfTurnstile,
      request.headers.get('CF-Connecting-IP') || ''
    );
    if (!botCheck.ok) return jsonResponse({ error: botCheck.error }, 400);
    if (await findUserByEmail(env.DB, email)) {
      return jsonResponse({ error: 'an account with this email already exists' }, 409);
    }
    const checked = await verifyCode(env.DB, env, email, code);
    if (!checked.ok) return jsonResponse({ error: checked.error }, 400);
    try {
      const user = await createUser(env.DB, { email, password, name: body.name });
      const token = await signToken(env, user);
      return jsonResponse({
        ok: true, token,
        user: { id: user.id, email: user.email },
        account: await getAccount(env.DB, user.id),
      }, 201);
    } catch (e) {
      return jsonResponse({ error: String(e?.message || e).slice(0, 200) }, 400);
    }
  }

  if (path === '/api/auth/login' && method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    const user = await findUserByEmail(env.DB, email);
    if (!user || user.pwd_hash === '!disabled!') {
      return jsonResponse({ error: 'invalid email or password' }, 401);
    }
    if (!(await verifyPassword(password, user.salt, user.pwd_hash))) {
      return jsonResponse({ error: 'invalid email or password' }, 401);
    }
    const token = await signToken(env, user);
    return jsonResponse({
      ok: true, token,
      user: { id: user.id, email: user.email, name: user.name },
      account: await getAccount(env.DB, user.id),
    });
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    return jsonResponse({
      user: { id: user.id, email: user.email, name: user.name },
      account: await getAccount(env.DB, user.id),
    });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    // Stateless token: client simply drops it. Kept for API symmetry.
    return jsonResponse({ ok: true });
  }

  // Waffo payment webhook — must read the RAW body for signature verification.
  if (path === '/api/webhook/waffo' && method === 'POST') {
    try {
      const event = await verifyWebhook(env, request);
      const d0 = event.data || {};
      const type = String(event.eventType || '');

      // A refunded order must take its credits back, or buy → spend → refund
      // becomes free credits. Partial refunds take back only their share.
      if (type === 'refund.succeeded' || /^chargeback\./.test(type)) {
        const creditsHint = parseInt(
          d0.credits ?? d0.orderMetadata?.credits ?? d0.metadata?.credits, 10
        ) || 0;
        const r = await applyRefundClawback(env.DB, {
          eventKey: type + ':' + String(event.eventId || event.id || d0.refundId || ''),
          eventType: type,
          eventId: String(event.eventId || event.id || d0.refundId || ''),
          paymentId: String(d0.paymentId || ''),
          refundedAmount: d0.refundedAmount ?? d0.amount,
          originalAmount: d0.originalChargedAmount ?? d0.total,
          creditsHint,
        });
        return jsonResponse({ ok: true, refunded: true, deducted: r.deducted, points: r.points, note: r.note });
      }

      if (type !== 'order.completed') {
        return jsonResponse({ ok: true, ignored: type });
      }
      const d = event.data || {};
      // Credits may arrive in metadata (direct or nested) — fall back to productId mapping.
      let credits = parseInt(
        d.credits ?? d.orderMetadata?.credits ?? d.metadata?.credits, 10
      ) || 0;
      if (!credits) {
        const pid = String(d.productId || d.orderProductId || '');
        const map = {
          [env.WAFFO_PRODUCT_STARTER]: 100,
          [env.WAFFO_PRODUCT_GROWTH]: 400,
          [env.WAFFO_PRODUCT_SCALE]: 800,
        };
        credits = map[pid] || 0;
      }
      credits = Math.max(1, credits);
      if (!credits) return jsonResponse({ error: 'no credits in event' }, 400);
      const eventId = String(event.eventId || event.id || d.paymentId || '');
      const key = event.eventType + ':' + eventId;
      // Buyer email flows from checkout metadata → webhook, so credits land on
      // the right user account. Vendors vary on where they expose it.
      const buyerEmail = normalizeEmail(
        d.email || d.customerEmail || d.buyerEmail ||
        d.orderMetadata?.email || d.metadata?.email ||
        d.customer?.email || d.buyer?.email
      );
      const r = await applyWebhookTopUp(env.DB, {
        eventKey: key, eventType: event.eventType, eventId, credits,
        email: buyerEmail,
      });
      return jsonResponse({ ok: true, credited: r.credited, points: r.points });
    } catch (e) {
      return jsonResponse({ error: String(e?.message || e).slice(0, 200) }, 400);
    }
  }

  if (path === '/api/health') {
    return jsonResponse({ ok: true, app: env.APP_NAME || 'LeadsAI', date: today() });
  }

  // One-shot provisioning for the payment provider's review account.
  // Requires the ADMIN_SEED_KEY worker secret; disabled when that is unset.
  if (path === '/api/admin/seed' && method === 'POST') {
    const key = request.headers.get('x-admin-key') || '';
    if (!env.ADMIN_SEED_KEY || key !== env.ADMIN_SEED_KEY) {
      return jsonResponse({ error: 'forbidden' }, 403);
    }
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const email = normalizeEmail(body.email || '');
    const password = String(body.password || '');
    if (!validEmail(email) || password.length < 8) {
      return jsonResponse({ error: 'valid email and 8+ char password required' }, 400);
    }
    let user = await findUserByEmail(env.DB, email);
    let created = false;
    if (!user) {
      user = await createUser(env.DB, { email, password, name: String(body.name || 'Review account') });
      created = true;
    }
    return jsonResponse({ ok: true, id: user.id, email: user.email, created });
  }

  // ---- Admin console -------------------------------------------------------
  // Access is enforced in front of both /admin and /api/admin by Cloudflare
  // Access (application "LeadsAI Admin", allow-list: onepete@qq.com only).
  // Here we re-verify the signed Access JWT so a request that reaches the Worker
  // without passing Access is still rejected.
  if (path === '/api/admin/overview' && method === 'GET') {
    if (!(await isAdmin(request, env))) return jsonResponse({ error: 'unauthorized' }, 401);
    const [stats, list] = await Promise.all([
      adminStats(env.DB),
      adminUsers(env.DB, {
        q: url.searchParams.get('q') || '',
        limit: url.searchParams.get('limit') || '50',
        offset: url.searchParams.get('offset') || '0',
      }),
    ]);
    return jsonResponse({ stats, ...list });
  }

  if (path === '/api/stats' && method === 'GET') {
    return jsonResponse(await stats(env.DB));
  }

  if (path === '/api/sources' && method === 'GET') {
    return jsonResponse({ sources: await sourceStatus(env.DB) });
  }

  if (path === '/api/leads' && method === 'GET') {
    const user = await userFromRequest(request, env);
    // Optional worker filter. Only the worker's owner may view its mined list.
    const agentIdRaw = url.searchParams.get('agentId');
    let agentId = 0;
    let agent = null;
    if (agentIdRaw && /^\d+$/.test(agentIdRaw)) {
      agentId = parseInt(agentIdRaw, 10);
      if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
      agent = await env.DB.prepare(
        'SELECT id, name, user_id FROM agents WHERE id=?'
      ).bind(agentId).first();
      if (!agent || agent.user_id !== user.id) {
        return jsonResponse({ error: 'worker not found' }, 404);
      }
    }
    // Signed-out visitors get a preview of the shared pool, not a dump of it:
    // the limit is capped at 20 rows and paging stops at the second page, so
    // /api/leads cannot be walked end to end without an account.
    const rawLimit = parseInt(url.searchParams.get('limit') || env.DEFAULT_LIMIT || '40', 10) || 40;
    const rawOffset = parseInt(url.searchParams.get('offset') || '0', 10) || 0;
    const anon = !user;
    const effLimit = anon ? Math.min(Math.max(rawLimit, 1), 20) : rawLimit;
    const effOffset = anon ? Math.min(Math.max(rawOffset, 0), 20) : rawOffset;
    const result = await listLeads(env.DB, {
      q: url.searchParams.get('q') || '',
      country: url.searchParams.get('country') || '',
      classification: url.searchParams.get('classification') || '',
      agentId,
      limit: String(effLimit),
      offset: String(effOffset),
    });
    const rows = await decorateLeads(env.DB, user?.id || null, result.rows);
    return jsonResponse({
      leads: rows,
      count: rows.length,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      freeUnlocks: FREE_UNLOCKS,
      exclusiveDays: EXCLUSIVE_DAYS,
      agentFilter: agent ? { id: agent.id, name: agent.name } : null,
    });
  }

  // Unlock a lead's contacts: 1 credit per reveal. Must be logged in.
  const unlockMatch = path.match(/^\/api\/leads\/(\d+)\/unlock$/);
  if (unlockMatch && method === 'POST') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    const r = await unlockLead(env.DB, user.id, parseInt(unlockMatch[1], 10));
    return jsonResponse(r);
  }

  const stageMatch = path.match(/^\/api\/leads\/(\d+)\/stage$/);
  if (stageMatch && method === 'POST') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    const leadId = parseInt(stageMatch[1], 10);
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const stage = normalizeStage(body.stage);
    if (!stage) return jsonResponse({ error: 'stage must be one of ' + STAGES.join(', ') }, 400);
    await setStage(env.DB, user.id, leadId, stage);
    return jsonResponse({ ok: true, stage });
  }

  // All pipeline stages for this user (used by the contact book).
  if (path === '/api/me/stages' && method === 'GET') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    await ensureStageTable(env.DB);
    const r = await env.DB.prepare('SELECT lead_id, stage FROM lead_stage WHERE user_id=?')
      .bind(user.id).all();
    const stages = {};
    (r.results || []).forEach(x => { stages[x.lead_id] = x.stage; });
    return jsonResponse({ stages, options: STAGES });
  }

  if (path.startsWith('/api/leads/') && method === 'GET') {
    const id = parseInt(path.split('/')[3], 10);
    if (!Number.isFinite(id)) return jsonResponse({ error: 'invalid id' }, 400);
    const user = await userFromRequest(request, env);
    const uid = user?.id || null;
    // Four D1 round-trips in parallel instead of serially.
    const [lead, stage, ok, exMap] = await Promise.all([
      getLead(env.DB, id),
      getStage(env.DB, uid, id),
      isUnlocked(env.DB, uid, id),
      exclusiveInfoFor(env.DB, uid, [id]),
    ]);
    if (!lead) return jsonResponse({ error: 'not found' }, 404);
    const ex = exMap.get(id) || {};
    const base = {
      ...lead,
      stage,
      unlocked: ok,
      exclusiveMine: !!ex.mineDaysLeft,
      exclusiveDaysLeft: ex.mineDaysLeft || 0,
      exclusiveByOther: !!ex.otherDaysLeft,
      otherDaysLeft: ex.otherDaysLeft || 0,
    };
    if (!ok) return jsonResponse({ ...base, contacts: [], primary_contact: null });
    return jsonResponse(base);
  }

  // The user's own contact book: every lead they have unlocked, contacts included.
  if (path === '/api/me/unlocked' && method === 'GET') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    const r = await listUnlockedLeads(env.DB, user.id, {
      q: url.searchParams.get('q') || '',
      limit: url.searchParams.get('limit') || '40',
      offset: url.searchParams.get('offset') || '0',
    });
    const smap = await stagesFor(env.DB, user.id, r.leads.map(l => l.id));
    r.leads.forEach(l => { l.stage = smap.get(l.id) || 'New'; });
    // Funnel counts across the whole contact book (all stages, ignores paging).
    await ensureStageTable(env.DB);
    const cnt = await env.DB.prepare(
      `SELECT COALESCE(ls.stage,'New') AS s, COUNT(*) AS c
         FROM unlocked_contacts uc
         LEFT JOIN lead_stage ls ON ls.lead_id = uc.lead_id AND ls.user_id = uc.user_id
        WHERE uc.user_id = ?
        GROUP BY 1`
    ).bind(user.id).all();
    const stageCounts = { New: 0, Contacted: 0, Qualified: 0, Won: 0 };
    (cnt.results || []).forEach(x => { stageCounts[x.s] = x.c; });
    r.stageCounts = stageCounts;
    return jsonResponse(r);
  }

  if (path === '/api/account' && method === 'GET') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    return jsonResponse(await getAccount(env.DB, user.id));
  }

  // Real checkout: create a Waffo hosted checkout session and return its URL.
  // Credits are NOT granted here — only the verified webhook grants them.
  if (path === '/api/checkout' && method === 'POST') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const plan = String(body.plan || '').slice(0, 40);
    const credits = Math.max(1, parseInt(body.credits, 10) || 0);
    if (!plan || !credits) return jsonResponse({ error: 'plan and credits required' }, 400);
    const envKey = 'WAFFO_PRODUCT_' + plan.toUpperCase();
    const productId = env[envKey];
    if (!productId) {
      return jsonResponse({ error: 'no product configured for plan ' + plan }, 400);
    }
    try {
      const origin = url.origin && /^https:\/\//i.test(url.origin)
        ? url.origin : '';
      const session = await createCheckoutSession(env, {
        productId,
        currency: env.WAFFO_CURRENCY || 'USD',
        credits,
        plan,
        // Always use the authenticated user's email so webhook credits cannot
        // be redirected to someone else's account by tampering with the request.
        email: user.email,
        successUrl: origin ? origin + '/app/?paid=1' : '',
      });
      return jsonResponse({ ok: true, checkoutUrl: session.checkoutUrl,
        sessionId: session.sessionId, expiresAt: session.expiresAt });
    } catch (e) {
      return jsonResponse({ error: String(e?.message || e).slice(0, 200) }, 502);
    }
  }

  // Lets the hire form preview what a Chinese keyword / country turns into
  // before spending credits. Anonymous, cheap, no pool scan.
  if (path === '/api/terms/resolve' && method === 'POST') {
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const kw = expandKeywords(body.keywords || []);
    const ct = expandCountries(body.countries || []);
    return jsonResponse({
      keywords: kw.words, unknownKeywords: kw.unknown, keywordMap: kw.map,
      countries: ct.codes, unknownCountries: ct.unknown, countryMap: ct.map,
    });
  }

  // Dry run for the hire form: free, no credits, tells the user how many
  // leads the keywords + countries would actually reach today.
  if (path === '/api/agents/preview' && method === 'POST') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const kw = expandKeywords((body.keywords || []).map(k => String(k || '').trim().slice(0, 40)).filter(Boolean));
    const ct = expandCountries(body.countries || []);
    const keywords = kw.words;
    const countries = ct.codes;
    const r = await previewAgentMatch(env.DB, { keywords, countries });
    const known = Object.keys(r.poolCountries);
    const unknownCountries = countries.filter(c => !known.includes(c));
    const countriesInPool = known
      .map(code => ({ code, n: r.poolCountries[code] }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 40);
    return jsonResponse({
      hits: r.hits,
      pool: r.pool,
      sample: r.sample,
      keywords: r.keywords,
      expandedKeywords: keywords,
      unknownKeywords: kw.unknown,
      keywordMap: kw.map,
      resolvedCountries: countries,
      countryMap: ct.map,
      unknownCountries,
      countriesInPool,
    });
  }

  if (path === '/api/agents' && method === 'GET') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    return jsonResponse({ agents: await listAgents(env.DB, user.id) });
  }

  if (path === '/api/agents' && method === 'POST') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const name = String(body.name || '').trim();
    if (!name) return jsonResponse({ error: 'name is required' }, 400);
    let keywords = [], countries = [];
    try { keywords = expandKeywords((body.keywords || []).slice(0, 12)).words; } catch { keywords = []; }
    try { countries = expandCountries((body.countries || []).slice(0, 12)).codes; } catch { countries = []; }
    const charge = await chargeCredits(env.DB, user.id, 10, 'Hire digital worker');
    if (!charge.ok) {
      return jsonResponse({ error: 'Insufficient credits (need 10)', points: charge.points }, 402);
    }
    const id = await createAgent(env.DB, user.id, name, { keywords, countries });
    // The 10 credits a worker costs come back as 10 unlocks, so hiring is never
    // a pure cost with nothing to show for it.
    const bonus = await grantHireBonus(env.DB, user.id, 10);
    return jsonResponse({ ok: true, id, name, points: charge.points, charged: 10, bonus });
  }

  const fireMatch = path.match(/^\/api\/agents\/(\d+)$/);
  if (fireMatch && method === 'DELETE') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    const id = parseInt(fireMatch[1], 10);
    if (id === 1) return jsonResponse({ error: 'default worker cannot be removed' }, 400);
    const ok = await fireAgent(env.DB, user.id, id);
    if (!ok) return jsonResponse({ error: 'worker not found' }, 404);
    return jsonResponse({ ok: true });
  }

  const editMatch = path.match(/^\/api\/agents\/(\d+)$/);
  if (editMatch && method === 'PATCH') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    const id = parseInt(editMatch[1], 10);
    let body = {};
    try { body = await request.json(); } catch { /* empty */ }
    const ok = await updateAgentProfile(env.DB, user.id, id, {
      keywords: expandKeywords(body.keywords || []).words,
      countries: expandCountries(body.countries || []).codes,
    });
    if (!ok) return jsonResponse({ error: 'worker not found' }, 404);
    return jsonResponse({ ok: true, id });
  }

  const mineMatch = path.match(/^\/api\/agents\/(\d+)\/mine$/);
  if (mineMatch && method === 'POST') {
    const user = await userFromRequest(request, env);
    if (!user) return jsonResponse({ error: 'not authenticated' }, 401);
    const charge = await chargeCredits(env.DB, user.id, 10, 'Worker scan');
    if (!charge.ok) {
      return jsonResponse({ error: 'Insufficient credits (need 10)', points: charge.points }, 402);
    }
    const added = await mineLeads(env.DB, user.id, parseInt(mineMatch[1], 10), 20);
    if (added < 0) return jsonResponse({ error: 'worker not found' }, 404);
    return jsonResponse({ added, points: charge.points, charged: 10 });
  }

  if (path === '/api/scan' && method === 'POST') {
    if (env.SCAN_TOKEN && url.searchParams.get('token') !== env.SCAN_TOKEN) {
      return jsonResponse({ error: 'invalid token' }, 401);
    }
    const source = url.searchParams.get('source') || 'ted';
    if (!SOURCES.includes(source)) {
      return jsonResponse({ error: 'source must be one of ' + SOURCES.join(', ') }, 400);
    }
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 300);
    const keyword = url.searchParams.get('keyword') || '';
    // Explicit page for register sources: lets an operator re-walk a page after
    // a parser fix instead of waiting for the cursor to come round again.
    const page = parseInt(url.searchParams.get('page') || '0', 10) || 0;
    const record = await runSource(env, source, limit, keyword, { page });
    return jsonResponse(record);
  }

  return jsonResponse({ error: 'not found' }, 404);
}

const STATIC_ASSET_RE = /\.(?:css|js|png|svg|ico|jpe?g|webp|woff2?|txt|xml)$/i;

function withAssetHeaders(res, pathname) {
  const h = new Headers(res.headers);
  // HSTS is normally a Cloudflare zone setting; emit it here too because the
  // available API token cannot edit Zone Settings.
  h.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'strict-origin-when-cross-origin');
  h.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  h.set('x-frame-options', 'SAMEORIGIN');

  const ct = String(h.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    // Short edge cache: repeat page loads skip the Worker and D1 entirely.
    // Kept at 60s (no purge API on this token) so edits still go live within a minute.
    h.set('cache-control', 'public, max-age=60, stale-while-revalidate=120');
    if (pathname.startsWith('/app/')) h.set('x-robots-tag', 'noindex, nofollow');
    if (pathname.startsWith('/admin')) {
      h.set('cache-control', 'no-store');
      h.set('x-robots-tag', 'noindex, nofollow');
    }
  } else if (pathname === '/security.txt' || pathname === '/robots.txt' || pathname === '/.well-known/security.txt') {
    // Small plain-text files change without a filename hash; a long immutable
    // TTL here once pinned a stale security.txt at the edge.
    h.set('cache-control', 'public, max-age=600');
  } else if (pathname === '/sponsor.js') {
    // Sponsor config changes without a filename hash; never pin at the edge.
    h.set('cache-control', 'public, max-age=0, must-revalidate');
  } else if (STATIC_ASSET_RE.test(pathname)) {
    h.set('cache-control', 'public, max-age=31536000, immutable');
  } else {
    h.set('cache-control', 'public, max-age=3600');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const proto = request.headers.get('X-Forwarded-Proto') || url.protocol.replace(':', '');

    // Canonical redirects. Cloudflare's "Always Use HTTPS" could not be enabled
    // with the current API token, so handle it at the Worker layer.
    if (proto === 'http') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.hostname.toLowerCase() === 'www.leadsai.cc') {
      url.hostname = 'leadsai.cc';
      return Response.redirect(url.toString(), 301);
    }
    // /pricing is a common URL people try to guess. The pricing block lives on
    // the homepage as #pricing, so send anyone who lands here straight to it.
    if (url.pathname === '/pricing' || url.pathname === '/pricing/') {
      url.pathname = '/';
      url.hash = '#pricing';
      return Response.redirect(url.toString(), 301);
    }
    // Static assets serve /zh/index.html for /zh/, but the bare /zh should
    // resolve to the slash form so relative links and canonical stay consistent.
    if (url.pathname === '/zh') {
      url.pathname = '/zh/';
      return Response.redirect(url.toString(), 301);
    }

    try {
      // Cloudflare Worker static assets may skip dotfiles; serve security.txt
      // from the root file at the standard well-known path.
      if (url.pathname === '/.well-known/security.txt') {
        url.pathname = '/security.txt';
        request = new Request(url.toString(), request);
      }
      // /sitemap.xml had a zero-byte body cached at the edge with an immutable
      // TTL, and this token cannot purge cache. Serve it from a fresh asset
      // path with a short TTL so later edits actually take effect.
      if (url.pathname === '/sitemap.xml' || url.pathname === '/sitemap-main.xml') {
        const assetUrl = new URL('/sitemap-main.xml', url);
        const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
        const h = new Headers(res.headers);
        h.set('content-type', 'application/xml; charset=utf-8');
        h.set('cache-control', 'public, max-age=600');
        h.set('x-content-type-options', 'nosniff');
        return new Response(res.body, { status: res.status, headers: h });
      }
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, url);
      if (env.ASSETS) return withAssetHeaders(await env.ASSETS.fetch(request), url.pathname);
      return jsonResponse({ error: 'assets not configured' }, 500);
    } catch (e) {
      return jsonResponse({ error: String(e?.message || e).slice(0, 300) }, 500);
    }
  },

  async scheduled(controller, env, ctx) {
    const group = sourceForCron(controller.cron);
    if (!group) return;
    // A trigger can carry more than one source: the group is expanded here and
    // its members run in parallel, so the wall clock stays at the slowest member
    // rather than their sum.
    const plan = CRON_GROUPS[group] || [];
    ctx.waitUntil(Promise.all(plan.map(p =>
      runSource(env, p.source, p.limit)
        .then(r => console.log('[cron]', group, p.source, JSON.stringify(r)))
        .catch(e => console.error('[cron]', group, p.source, String(e?.message || e)))
    )));
  },
};

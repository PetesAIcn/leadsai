// Small shared helpers. No external dependencies.

export function clean(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

// TED sometimes returns every joint buyer's country in one field ("HRV,HRV").
// Keep one usable code so country chips and filters stay clean.
export function normCountry(raw) {
  const s = String(raw == null ? '' : raw).toUpperCase();
  const three = s.match(/[A-Z]{3}/);
  if (three) return three[0];
  const two = s.match(/[A-Z]{2}/);
  return two ? two[0] : '';
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function truncate(s, n = 220) {
  s = clean(s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

// TED multilingual fields arrive as either a string or an array, keyed by language.
// Prefer English, then multilingual "mul", then any available value.
export function multilingual(value) {
  if (value == null) return '';
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) return clean(value.map(multilingual).filter(Boolean).join(' / '));
  if (typeof value === 'object') {
    const order = ['eng', 'mul', 'en', 'fra', 'deu', 'spa', 'ita'];
    for (const k of order) {
      if (value[k] != null) {
        const v = multilingual(value[k]);
        if (v) return v;
      }
    }
    for (const k of Object.keys(value)) {
      const v = multilingual(value[k]);
      if (v) return v;
    }
  }
  return '';
}

// Same language-preference logic as multilingual(), but returns only the first
// available value instead of joining every translation. Use for proper nouns
// (buyer / organisation names) where "Name EN / Name FR / Name DE" would turn a
// short label into a 300-character string.
export function firstLang(value) {
  if (value == null) return '';
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) {
    for (const v of value) {
      const got = firstLang(v);
      if (got) return got;
    }
    return '';
  }
  if (typeof value === 'object') {
    const order = ['eng', 'mul', 'en', 'fra', 'deu', 'spa', 'ita'];
    for (const k of order) {
      if (value[k] != null) {
        const v = firstLang(value[k]);
        if (v) return v;
      }
    }
    for (const k of Object.keys(value)) {
      const v = firstLang(value[k]);
      if (v) return v;
    }
  }
  return '';
}

export function num(value) {
  if (value == null || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return clean(String(value));
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

export function hashToken(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'x-robots-tag': 'noindex, nofollow',
      ...headers,
    },
  });
}

export async function fetchJson(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export const SOURCES = ['ted', 'greenhouse', 'remoteok', 'ashby', 'osm', 'registry', 'ch'];

// One trigger per GROUP, not per source: Cloudflare's free plan caps cron
// triggers, and the two Overpass-backed directory run and the two light job
// boards each fit comfortably inside one invocation when fetched in parallel.
// Returned value is a group key that index.js expands into [{source, limit}].
export function sourceForCron(cron) {
  const map = {
    '0 0,6,12,18 * * *': 'ted',
    '30 2 * * *': 'jobs',        // greenhouse + remoteok
    '45 2 * * *': 'ashby',
    '0 3 * * *': 'directory',    // osm + registry
  };
  return map[cron] || '';
}

export const CRON_GROUPS = {
  ted: [{ source: 'ted', limit: 100 }],
  jobs: [{ source: 'greenhouse', limit: 40 }, { source: 'remoteok', limit: 40 }],
  ashby: [{ source: 'ashby', limit: 250 }],
  directory: [{ source: 'osm', limit: 30 }, { source: 'registry', limit: 40 }, { source: 'ch', limit: 50 }],
};

// ---------------------------------------------------------------------------
// Contact hygiene: only institutional role mailboxes are stored, never the
// mailbox of a named individual. Generic team inboxes (procurement@, info@,
// tenders.team@) pass; firstname.lastname@, personal aliases and machine
// senders are rejected. This keeps the published contact fields limited to
// organisation-level data, as stated on the site and in the privacy policy.
const ROLE_TOKENS = new Set([
  'info', 'contact', 'contacts', 'contactus', 'hello', 'office', 'mail', 'general',
  'admin', 'administration', 'enquiries', 'enquiry', 'procurement', 'tenders', 'tender',
  'tendering', 'contracts', 'contract', 'purchasing', 'purchase', 'buyer', 'buyers',
  'sales', 'jobs', 'job', 'hr', 'careers', 'career', 'recruitment', 'press', 'media',
  'support', 'service', 'services', 'team', 'bdi', 'bid', 'bids', 'commercial',
  'partnerships', 'partners', 'marketing', 'finance', 'legal', 'dpo', 'privacy',
  'gdpr', 'webmaster', 'reception', 'secretariat', 'registrar', 'customer',
  'customerservice', 'accounts', 'billing', 'export', 'exports', 'invoicing',
  'registro', 'protocollo', 'segreteria', 'kontakt', 'info', 'poststelle',
]);

export function isRoleMailbox(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e.includes('@')) return false;
  const [local, domain] = e.split('@');
  if (!local || !domain || !domain.includes('.')) return false;
  if (/^(noreply|no-reply|donotreply|do-not-reply|notifications?|alerts?|bounce|mailer)/.test(local)) return false;
  if (ROLE_TOKENS.has(local)) return true;
  const tokens = local.split(/[._\-+]/).filter(Boolean);
  return tokens.length > 0 && tokens.every(t => ROLE_TOKENS.has(t) || t.length <= 3);
}

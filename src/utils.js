// Small shared helpers. No external dependencies.

export function clean(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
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

export const SOURCES = ['ted', 'greenhouse', 'remoteok', 'ashby'];

export function sourceForCron(cron) {
  const map = {
    '0 0,6,12,18 * * *': 'ted',
    '15 2 * * *': 'greenhouse',
    '30 2 * * *': 'remoteok',
    '45 2 * * *': 'ashby',
  };
  return map[cron] || '';
}

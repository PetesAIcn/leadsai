// Email + password auth for Cloudflare Workers — zero dependencies, Web Crypto only.
// PBKDF2-SHA256 password hashing + HMAC-signed bearer tokens (stateless).
// Free tier friendly: no external service, no DB sessions table needed.

const enc = new TextEncoder();
const ITER = 100000;
const SESSION_DAYS = 30;

function b64url(bytes) {
  let s = '';
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function toHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function fromHex(hex) {
  const h = String(hex || '');
  const out = new Uint8Array(Math.floor(h.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function eq(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase().slice(0, 254);
}
export function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

async function pbkdf2(password, saltBytes, iterations = ITER) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' }, key, 256
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(String(password || ''), salt);
  return { salt: toHex(salt), hash: toHex(hash) };
}

export async function verifyPassword(password, saltHex, expectedHex) {
  try {
    const salt = fromHex(saltHex);
    const actual = await pbkdf2(String(password || ''), salt);
    return eq(actual, fromHex(expectedHex));
  } catch { return false; }
}

async function secretKey(env, purpose) {
  const material = env.AUTH_SECRET || env.WAFFO_MERCHANT_ID || 'leadscope-dev-secret';
  return await crypto.subtle.importKey(
    'raw', enc.encode(material + ':' + purpose),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']
  );
}

// Token payload: { uid, email, exp(unix seconds) }
export async function signToken(env, user) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const payload = b64url(enc.encode(JSON.stringify({
    uid: user.id, email: user.email, exp,
  })));
  const key = await secretKey(env, 'session');
  const sig = b64url(await crypto.subtle.sign('HMAC', key, enc.encode(payload)));
  return payload + '.' + sig;
}

export async function verifyToken(env, token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return null;
    const key = await secretKey(env, 'session');
    const ok = await crypto.subtle.verify('HMAC', key, unb64url(parts[1]), enc.encode(parts[0]));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    if (!data.uid || !data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch { return null; }
}

export async function userFromRequest(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const data = await verifyToken(env, auth.slice(7).trim());
  if (!data) return null;
  // Re-read from DB so deletions/changes take effect immediately.
  const row = await env.DB.prepare('SELECT id, email, name, created_at FROM users WHERE id=?')
    .bind(data.uid).first();
  return row || null;
}

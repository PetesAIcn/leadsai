// Cloudflare Access verification for the /admin console.
// Requests that reach the Worker through Access carry a `Cf-Access-Jwt-Assertion`
// header signed by the Zero Trust team. We verify the RS256 signature against the
// team JWKS and check the email claim against the single allowed operator.

const TEAM = 'lingering-cloud-a2df';
const ISSUER = `https://${TEAM}.cloudflareaccess.com`;
const JWKS_URL = `${ISSUER}/cdn-cgi/access/certs`;

let jwksCache = { at: 0, keys: [] };

function b64urlToBytes(s) {
  const norm = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 ? '='.repeat(4 - norm.length % 4) : '';
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlToJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

async function teamKeys() {
  if (jwksCache.keys.length && Date.now() - jwksCache.at < 3600e3) return jwksCache.keys;
  const r = await fetch(JWKS_URL, { cf: { cacheTtl: 3600 } });
  const j = await r.json();
  jwksCache = { at: Date.now(), keys: (j && j.keys) || [] };
  return jwksCache.keys;
}

/** Returns the verified Access payload, or null when the request is not trusted. */
export async function verifyAccess(request) {
  const jwt = request.headers.get('cf-access-jwt-assertion');
  if (!jwt) return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = b64urlToJson(parts[0]);
    payload = b64urlToJson(parts[1]);
  } catch { return null; }
  if (header.alg !== 'RS256') return null;
  if (payload.iss !== ISSUER) return null;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
  let keys;
  try { keys = await teamKeys(); } catch { return null; }
  const jwk = keys.find((k) => k.kid === header.kid) || keys[0];
  if (!jwk || !jwk.n || !jwk.e) return null;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    return ok ? payload : null;
  } catch { return null; }
}

export function allowedOperator(env) {
  return String(env.ADMIN_EMAIL || 'onepete@qq.com').toLowerCase();
}

/** True only for a signed Access session belonging to the operator mailbox. */
export async function isAdmin(request, env) {
  const payload = await verifyAccess(request);
  if (!payload) return false;
  const email = String(payload.email || '').toLowerCase();
  return email !== '' && email === allowedOperator(env);
}

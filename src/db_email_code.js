// Email verification codes, stored hashed in D1. No plaintext codes on disk.
// Flow: /api/auth/send-code -> email -> /api/auth/verify-code -> account created.

const enc = new TextEncoder();
const CODE_MINUTES = 10;
const RESEND_COOLDOWN_MS = 60 * 1000;   // min gap between sends per email
const MAX_ATTEMPTS = 5;

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function codeHash(env, email, code) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(String(env.JWT_SECRET || 'leadsai-code')),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${email}:${code}`));
  return toHex(sig);
}
function randomCode() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(n).padStart(6, '0');
}

// Issue a fresh code for an email. Enforces a cooldown to prevent abuse.
// Returns { ok, error?, expiresIn? }.
export async function issueCode(db, env, email) {
  const now = new Date();
  const last = await db.prepare(
    'SELECT created_at, expires_at FROM email_codes WHERE email=? ORDER BY created_at DESC LIMIT 1'
  ).bind(email).first();
  if (last && last.created_at) {
    const lastMs = Date.parse(String(last.created_at).replace(' ', 'T') + 'Z');
    if (Number.isFinite(lastMs) && now.getTime() - lastMs < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil((RESEND_COOLDOWN_MS - (now.getTime() - lastMs)) / 1000);
      return { ok: false, error: `Please wait ${wait}s before requesting another code` };
    }
  }
  const code = randomCode();
  const hash = await codeHash(env, email, code);
  const expires = new Date(now.getTime() + CODE_MINUTES * 60000);
  await db.prepare(
    `INSERT INTO email_codes(email, code_hash, expires_at, attempts, created_at) VALUES(?,?,?,0,?)`
  ).bind(email, hash, expires.toISOString().replace('T', ' ').slice(0, 19),
    now.toISOString().replace('T', ' ').slice(0, 19)).run();
  return { ok: true, code, expiresIn: CODE_MINUTES * 60 };
}

// Verify a submitted code. Returns { ok, error? }.
export async function verifyCode(db, env, email, code) {
  const row = await db.prepare(
    'SELECT code_hash, expires_at, attempts FROM email_codes WHERE email=? ORDER BY created_at DESC LIMIT 1'
  ).bind(email).first();
  if (!row) return { ok: false, error: 'No verification code. Request one first.' };
  const nowMs = Date.now();
  const expMs = Date.parse(String(row.expires_at).replace(' ', 'T') + 'Z');
  if (Number.isFinite(expMs) && nowMs > expMs) {
    return { ok: false, error: 'Code expired. Request a new one.' };
  }
  if ((row.attempts || 0) >= MAX_ATTEMPTS) {
    return { ok: false, error: 'Too many attempts. Request a new code.' };
  }
  const hash = await codeHash(env, email, String(code || '').trim());
  if (hash !== row.code_hash) {
    await db.prepare('UPDATE email_codes SET attempts=attempts+1 WHERE email=?').bind(email).run();
    return { ok: false, error: 'Wrong code.' };
  }
  // Consume the code so it cannot be reused.
  await db.prepare('DELETE FROM email_codes WHERE email=?').bind(email).run();
  return { ok: true };
}

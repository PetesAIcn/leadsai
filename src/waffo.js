// Waffo Pancake payment integration (real payments, no demo mode).
// - Server-to-server writes: RSA-SHA256 request signing with merchant private key.
// - Webhook verification: RSA-SHA256 with Waffo public key over `${t}.${rawBody}`.
// All keys come from Cloudflare secrets / vars — never hard-coded.

const BASE = 'https://api.waffo.ai';

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

function pemToDer(pem) {
  const body = String(pem || '')
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\\n/g, '')   // dotenv literal \n escaping
    .replace(/\s+/g, '');
  return b64ToBytes(body);
}

// Wrap a DER-encoded PKCS#1 RSAPrivateKey into PKCS#8 PrivateKeyInfo.
function pkcs1ToPkcs8(der) {
  // Read the inner SEQUENCE (RSAPrivateKey) using a minimal DER length parser.
  function readLen(bytes, i) {
    let b = bytes[i++];
    if (b < 0x80) return [b, i];
    const n = b & 0x7f;
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 8) | bytes[i++];
    return [v, i];
  }
  // der = 0x30 <len> <content>; find content start.
  let i = 1;
  const [, contentStart] = readLen(der, i);
  const inner = der.slice(contentStart);
  const version = b64ToBytes('AgEA'); // INTEGER 0
  // RSA encryption algorithm identifier: SEQUENCE { OID 1.2.840.113549.1.1.1, NULL }
  const rsaAlg = b64ToBytes('MA0GCSqGSIb3DQEBAQUA');
  const innerLen = encodeLen(inner.length);
  const algLen = encodeLen(rsaAlg.length);
  const versionLen = encodeLen(version.length);
  const bodyLen = encodeLen(version.length + versionLen.length +
    rsaAlg.length + algLen.length + inner.length + innerLen.length);
  const out = new Uint8Array(
    1 + bodyLen.length + version.length + versionLen.length +
    rsaAlg.length + algLen.length + inner.length + innerLen.length
  );
  let o = 0;
  out[o++] = 0x30; for (const b of bodyLen) out[o++] = b;
  for (const b of version) out[o++] = b; for (const b of versionLen) out[o++] = b;
  for (const b of rsaAlg) out[o++] = b; for (const b of algLen) out[o++] = b;
  for (const b of inner) out[o++] = b; for (const b of innerLen) out[o++] = b;
  return out;
}
function encodeLen(n) {
  if (n < 0x80) return [n];
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return [0x80 | bytes.length, ...bytes];
}

async function importPrivateKey(pem) {
  const der = pemToDer(pem);
  const isPkcs1 = /BEGIN RSA PRIVATE KEY/.test(String(pem || ''));
  const keyData = isPkcs1 ? pkcs1ToPkcs8(der) : der;
  return crypto.subtle.importKey(
    'pkcs8', keyData,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign']
  );
}

async function importPublicKey(pem) {
  const der = pemToDer(pem);
  // SPKI DER is what Waffo dashboard exposes. Fall back to PKCS1 public key.
  try {
    return await crypto.subtle.importKey(
      'spki', der,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false, ['verify']
    );
  } catch {
    // PKCS#1 RSAPublicKey -> wrap in SPKI header for WebCrypto.
    const spkiPrefix = b64ToBytes('MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA');
    // This fallback only covers 2048-bit keys; dashboard keys are SPKI normally.
    const wrapped = new Uint8Array(spkiPrefix.length + der.length);
    wrapped.set(spkiPrefix, 0);
    wrapped.set(der, spkiPrefix.length);
    return crypto.subtle.importKey(
      'spki', wrapped,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false, ['verify']
    );
  }
}

async function sha256Base64(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return bytesToB64(buf);
}

// RSA-SHA256 sign a Waffo API request and POST it. path must start with '/'.
export async function signedPost(env, path, body) {
  const merchantId = env.WAFFO_MERCHANT_ID;
  const privateKey = env.WAFFO_PRIVATE_KEY;
  if (!merchantId || !privateKey) {
    throw new Error('Waffo credentials not configured');
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bodyStr = JSON.stringify(body || {});
  const bodyHash = await sha256Base64(bodyStr);
  const canonical = 'POST\n' + path + '\n' + timestamp + '\n' + bodyHash;
  const key = await importPrivateKey(privateKey);
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(canonical)
  );
  const headers = {
    'Content-Type': 'application/json',
    'X-Merchant-Id': merchantId,
    'X-Timestamp': timestamp,
    'X-Signature': bytesToB64(sig),
  };
  if (env.WAFFO_IDEMPOTENCY_SECRET) {
    const token = crypto.randomUUID();
    headers['X-Idempotency-Key'] = merchantId + '-' + token;
  }
  const res = await fetch(BASE + path, {
    method: 'POST', headers, body: bodyStr,
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
  if (!res.ok) {
    const msg = (data.errors && data.errors[0] && data.errors[0].message) || ('HTTP ' + res.status);
    throw new Error('Waffo ' + res.status + ': ' + msg);
  }
  return data?.data || data;
}

// Create a hosted checkout session for a one-time credit pack.
// metadata carries tenant + credits so the webhook can credit the right amount.
export async function createCheckoutSession(env, { productId, currency, credits, plan, email, successUrl }) {
  if (!productId) throw new Error('productId not configured for this plan');
  const body = {
    productId,
    currency: currency || 'USD',
    language: 'en',
    expiresInSeconds: 1800,
    metadata: {
      app: 'leadscope',
      plan: String(plan || 'credits').slice(0, 40),
      credits: String(credits),
      // Include email in metadata too, so the webhook can reliably map the
      // payment back to the right tenant (buyerEmail field may not echo back).
      ...(email ? { email: String(email).slice(0, 120) } : {}),
    },
  };
  if (email) body.buyerEmail = String(email).slice(0, 120);
  // Must be an absolute https:// URL. Optional — Waffo falls back to its success page.
  if (successUrl && /^https:\/\//i.test(successUrl)) body.successUrl = successUrl;
  const data = await signedPost(env, '/v1/actions/checkout/create-session', body);
  return {
    sessionId: data.sessionId || data.checkoutSessionId || '',
    checkoutUrl: data.checkoutUrl || '',
    expiresAt: data.expiresAt || '',
  };
}

// Waffo's official built-in webhook verification public keys (not secrets — safe to embed).
// Mirrors @waffo/pancake-ts: try prod key first, then test key.
const WAFFO_TEST_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZG
b1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/
SCnSfvKkLIjy4Hk7BuCgB174C0ydan7J+KgXLkOwgCAxxB68t2tezldwo74ZpXgn
F49opzMvQ9prEwIAWOE+kV9iK6gx/AckSMtHIHpUesoPDkldpmFHlB2qpf1vsFTZ
5kD6DmGl+2GIVK01aChy2lk8pLv0yUMu18v44sLkO5M44TkGPJD9qG09wrvVG2wp
OTVCn1n5pP8P+HRLcgzbUB3OlZVfdFurn6EZwtyL4ZD9kdkQ4EZE/9inKcp3c1h4
xwIDAQAB
-----END PUBLIC KEY-----`;
const WAFFO_PROD_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz+xApdTIb4ua+DgZKQ54
iBsD82ybyhGCLRETONW4Jgbb3A8DUM1LqBk6r/CmTOCHqLalTQHNigvP3R5zkDNX
iRJz6gA4MJ/+8K0+mnEE2RISQzN+Qu65TNd6svb+INm/kMaftY4uIXr6y6kchtTJ
dwnQhcKdAL2v7h7IFnkVelQsKxDdb2PqX8xX/qwd01iXvMcpCCaXovUwZsxH2QN5
ZKBTseJivbhUeyJCco4fdUyxOMHe2ybCVhyvim2uxAl1nkvL5L8RCWMCAV55LLo0
9OhmLahz/DYNu13YLVP6dvIT09ZFBYU6Owj1NxdinTynlJCFS9VYwBgmftosSE1U
dwIDAQAB
-----END PUBLIC KEY-----`;

// Verify Waffo webhook signature. Returns parsed event or throws.
export async function verifyWebhook(env, request) {
  const sigHeader = request.headers.get('X-Waffo-Signature') || '';
  const eventTypeHeader = request.headers.get('X-Waffo-Event') || '';
  const m = sigHeader.match(/t=(\d+),v1=([A-Za-z0-9+/=]+)/);
  if (!m) throw new Error('missing X-Waffo-Signature');
  const t = m[1];
  const sig = m[2];
  // Timestamp window: 45 minutes (Waffo retries reuse original signature).
  const now = Date.now();
  const ts = parseInt(t, 10);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 45 * 60 * 1000) {
    throw new Error('webhook timestamp outside window');
  }
  const rawBody = await request.text();
  const inputStr = t + '.' + rawBody;
  const sigBytes = b64ToBytes(sig);
  const data = new TextEncoder().encode(inputStr);
  // A manually supplied public key takes priority; otherwise try built-in prod then test.
  let candidateKeys = [];
  if (env.WAFFO_WEBHOOK_PUBLIC_KEY) {
    candidateKeys = [env.WAFFO_WEBHOOK_PUBLIC_KEY];
  } else {
    candidateKeys = [WAFFO_PROD_PUBLIC_KEY, WAFFO_TEST_PUBLIC_KEY];
  }
  let ok = false;
  for (const pem of candidateKeys) {
    try {
      const key = await importPublicKey(pem);
      if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sigBytes, data)) {
        ok = true; break;
      }
    } catch { /* try next key */ }
  }
  if (!ok) throw new Error('invalid webhook signature');
  let event = {};
  try { event = JSON.parse(rawBody); } catch { throw new Error('invalid webhook JSON'); }
  if (eventTypeHeader && event.eventType && event.eventType !== eventTypeHeader) {
    throw new Error('event type mismatch');
  }
  // Optional guards: expected store / environment.
  if (env.WAFFO_STORE_ID && event.storeId && event.storeId !== env.WAFFO_STORE_ID) {
    throw new Error('store mismatch');
  }
  if (env.WAFFO_MODE && event.mode && event.mode !== env.WAFFO_MODE) {
    throw new Error('mode mismatch');
  }
  return event;
}

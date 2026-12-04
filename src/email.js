// Outbound email via Resend HTTP API (no SDK, Web Fetch only).
// Secret RESEND_API_KEY is set with `wrangler secret put`.
// From address comes from EMAIL_FROM var; defaults to ai@leadsai.cc.
// Until the domain is verified, set EMAIL_FROM to Resend's sandbox sender:
//   Onboarding <onboarding@resend.dev>  (only delivers to the account owner's email)
const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export function mailFrom(env) {
  return String(env.EMAIL_FROM || 'LeadsAI <ai@leadsai.cc>');
}

export function mailConfigured(env) {
  return !!env.RESEND_API_KEY;
}

// Send a plain-text email. Returns { ok } or { ok:false, error }.
export async function sendMail(env, { to, subject, text, html }) {
  if (!env.RESEND_API_KEY) {
    return { ok: false, error: 'Email service is not configured' };
  }
  try {
    const body = {
      from: mailFrom(env),
      to: [to],
      subject: String(subject || '').slice(0, 200),
      text: String(text || ''),
    };
    if (html) body.html = String(html);
    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.message || data?.error || `Resend HTTP ${res.status}`;
      return { ok: false, error: String(msg).slice(0, 200) };
    }
    return { ok: true, id: data?.id || '' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

// Verification-code email with both plain text and a light HTML version.
export async function sendVerifyCode(env, to, code, minutes) {
  const subject = `${code} is your LeadsAI verification code`;
  const text =
    `Your LeadsAI verification code is ${code}.\n\n` +
    `It expires in ${minutes} minutes. If you did not request this, ignore this email.\n\n` +
    `— LeadsAI`;
  const html =
    `<div style="font:15px/1.6 Arial,sans-serif;color:#17191c;max-width:520px">` +
    `<div style="font-size:20px;font-weight:700;margin-bottom:12px">Verify your LeadsAI email</div>` +
    `<div>Your verification code is:</div>` +
    `<div style="font-size:30px;font-weight:800;letter-spacing:6px;color:#1d4ed8;margin:14px 0">${code}</div>` +
    `<div style="color:#6b7280">This code expires in ${minutes} minutes. If you did not request it, you can ignore this email.</div>` +
    `<hr style="border:0;border-top:1px solid #e5e7eb;margin:18px 0">` +
    `<div style="color:#9ca3af;font-size:12px">LeadsAI · Global B2B leads Artificial Intelligence</div>` +
    `</div>`;
  return sendMail(env, { to, subject, text, html });
}

// Same 6-digit code, but worded as a password reset so the inbox subject
// never reads like a sign-up email.
export async function sendResetCode(env, to, code, minutes) {
  const subject = `${code} is your LeadsAI password reset code`;
  const text =
    `Use this code to set a new LeadsAI password: ${code}\n\n` +
    `It expires in ${minutes} minutes. If you did not ask for a reset, ignore this email — your password stays unchanged.\n\n` +
    `— LeadsAI`;
  const html =
    `<div style="font:15px/1.6 Arial,sans-serif;color:#17191c;max-width:520px">` +
    `<div style="font-size:20px;font-weight:700;margin-bottom:12px">Reset your LeadsAI password</div>` +
    `<div>Enter this code in the reset dialog:</div>` +
    `<div style="font-size:30px;font-weight:800;letter-spacing:6px;color:#1d4ed8;margin:14px 0">${code}</div>` +
    `<div style="color:#6b7280">The code expires in ${minutes} minutes. If you did not request a reset, ignore this email — your password stays unchanged.</div>` +
    `<hr style="border:0;border-top:1px solid #e5e7eb;margin:18px 0">` +
    `<div style="color:#9ca3af;font-size:12px">LeadsAI · Global B2B leads Artificial Intelligence</div>` +
    `</div>`;
  return sendMail(env, { to, subject, text, html });
}

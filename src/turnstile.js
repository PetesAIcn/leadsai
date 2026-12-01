// Cloudflare Turnstile server-side verification.
// The secret is stored as a Worker secret; the sitekey is public and lives in the app HTML.

export async function verifyTurnstile(env, token, remoteIp = '') {
  // If no secret is configured, fail open. This keeps local/dev deployments usable.
  if (!env.TURNSTILE_SECRET) return { ok: true, skipped: true };

  const response = String(token || '').trim();
  if (!response) return { ok: false, error: 'Security check is required' };

  const form = new FormData();
  form.append('secret', String(env.TURNSTILE_SECRET));
  form.append('response', response);
  if (remoteIp) form.append('remoteip', remoteIp);

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
    });
    if (!res.ok) return { ok: false, error: 'Security check failed. Please try again.' };
    const data = await res.json();
    if (data && data.success === true) return { ok: true };
    return { ok: false, error: 'Security check failed. Please try again.' };
  } catch (e) {
    return { ok: false, error: 'Security check is temporarily unavailable. Please try again.' };
  }
}

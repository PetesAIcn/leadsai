// TED (Tenders Electronic Daily) — EU official public procurement notices.
// Free, keyless JSON API: POST https://api.ted.europa.eu/v3/notices/search
// Docs: https://docs.ted.europa.eu/api/latest

import { clean, firstLang, multilingual, num, today, fetchJson, truncate, isRoleMailbox, normCountry } from '../utils.js';

function firstValue(v) {
  if (Array.isArray(v)) return clean(v.find(Boolean) || '');
  return clean(v || '');
}

const ENDPOINT = 'https://api.ted.europa.eu/v3/notices/search';

// Rotate procurement domains so daily scans surface fresh notices instead of
// re-fetching the same "food" batch (which de-duplicated to ~zero new leads).
export const TED_KEYWORDS = [
  'food', 'logistics', 'IT', 'packaging', 'pharmaceutical', 'construction',
  'energy', 'transport', 'medical', 'security', 'cleaning', 'furniture',
];

// 3 keywords per run (batched concurrency of 2). TED's Worker egress is slow
// (~35s/req) and rate-limits bursts, so we keep concurrency modest. The 6h
// slot rotates across all 12 domains 4×/day.
function rotatingKeywords() {
  const slot = Math.floor(Date.now() / (6 * 3600000));
  const start = (slot * 3) % TED_KEYWORDS.length;
  return Array.from({ length: 3 }, (_, i) => TED_KEYWORDS[(start + i) % TED_KEYWORDS.length]);
}

function dateFrom(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

async function grabTedSingle({ limit = 100, keyword = 'food', days = 90 } = {}) {
  const query = `FT~"${keyword.replace(/"/g, '')}" AND PD>=${dateFrom(days)} SORT BY publication-date DESC`;
  const body = {
    query,
    fields: [
      'publication-number', 'notice-title', 'buyer-name', 'buyer-country',
      'total-value', 'total-value-cur', 'deadline', 'classification-cpv',
      'buyer-email', 'organisation-tel-buyer', 'buyer-internet-address',
    ],
    limit: Math.min(Math.max(limit, 1), 100),
    scope: 'ACTIVE',
    paginationMode: 'ITERATION',
  };
  const data = await fetchJson(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, 45000); // TED's Worker egress is slow (~35s/req); 15s aborted every request

  const notices = data?.notices || [];
  const leads = [];
  for (const n of notices) {
    const pub = clean(n['publication-number']);
    const buyer = firstLang(n['buyer-name']);
    const title = multilingual(n['notice-title']);
    if (!pub || !buyer) continue;
    const country = normCountry(firstValue(n['buyer-country']));
    // TED puts every joint buyer on one notice. Keep the lead readable: name the
    // first buyer, but say how many organisations are behind the notice.
    const buyerCount = Array.isArray(n['buyer-name'])
      ? n['buyer-name'].filter((v) => firstLang(v)).length
      : 1;
    const value = num(n['total-value']);
    const currency = clean(n['total-value-cur']);
    const deadline = clean(String(n['deadline'] || '')).slice(0, 10);
    const cpv = Array.isArray(n['classification-cpv'])
      ? [...new Set(n['classification-cpv'].map(clean).filter(Boolean))].slice(0, 4).join(', ')
      : clean(n['classification-cpv']);
    const url = `https://ted.europa.eu/en/notice/-/detail/${encodeURIComponent(pub)}`;
    const parts = [title || 'Public contract notice'];
    if (value) parts.push(`Value: ${value}${currency ? ' ' + currency : ''}`);
    if (deadline) parts.push(`Deadline: ${deadline}`);
    if (cpv) parts.push(`CPV: ${cpv}`);

    const contacts = [];
    const phone = firstValue(n['organisation-tel-buyer']);
    const email = firstValue(n['buyer-email']);
    const site = firstValue(n['buyer-internet-address']);
    if (phone) contacts.push({ type: 'Phone', value: phone, src: 'TED', method: 'Public notice' });
    if (email && !/wrong|example\.com|test@/i.test(email) && isRoleMailbox(email)) {
      contacts.push({ type: 'Email', value: email, src: 'TED', method: 'Public notice' });
    }
    if (site) contacts.push({ type: 'Website', value: site, src: 'TED', method: 'Public notice' });
    contacts.push({ type: 'Website', value: url, src: 'TED', method: 'Public notice' });

    leads.push({
      co: buyer,
      region: country,
      country,
      agent: buyer,
      signal: 'Public procurement notice',
      date: today(),
      intentUrl: `ted://notice/${pub}`,
      snippet: truncate(`${buyer} | ${country || 'EU'}${buyerCount > 1 ? ` | ${buyerCount} joint buyers` : ''} | ${parts.join(' · ')}`),
      source_name: 'TED',
      score: 82,
      tier: 'actionable',
      cred: 'high',
      contacts,
    });
  }
  return { leads, raw: notices.length };
}

// A keyword hint narrows to one domain; otherwise rotate across a sliding
// 6-keyword window so each scheduled run brings genuinely new procurement.
export async function grabTed({ limit = 100, keyword = '', days = 90 } = {}) {
  const kws = keyword ? [keyword] : rotatingKeywords();
  // Concurrent fetches: total time = slowest keyword, not the sum. A failure
  // in one keyword never cancels the others (allSettled).
  const settled = await Promise.allSettled(
    kws.map(kw => grabTedSingle({ limit, keyword: kw, days }))
  );
  const leads = [];
  const seen = new Set();
  let raw = 0;
  settled.forEach((res, i) => {
    if (res.status !== 'fulfilled') {
      console.warn('[ted] keyword failed', kws[i], String(res.reason?.message || res.reason));
      return;
    }
    raw += res.value.raw;
    for (const lead of res.value.leads) {
      if (seen.has(lead.intentUrl)) continue;
      seen.add(lead.intentUrl);
      leads.push(lead);
    }
  });
  return { leads, raw, note: kws.join(',') };
}

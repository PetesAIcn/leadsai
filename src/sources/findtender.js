// UK Find a Tender — official UK public procurement notices (OCDS standard).
// Free, keyless JSON: https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages
// Worker-reachable and fast (~0.5s). Replaces the unreliable TED source for
// public-procurement buying signals.

import { clean, today, truncate, fetchJson } from '../utils.js';

const ENDPOINT = 'https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages';
const PAGE = 30; // keep each request ~8s (the API is slow; 100 would take 30s)

function pickEmail(parties) {
  for (const p of parties || []) {
    const cp = p?.contactPoint || {};
    const email = clean(cp.email);
    if (email && !/example\.com|test@/i.test(email)) return { email, name: clean(p.name) };
  }
  return {};
}

export async function grabFindTender({ limit = 120, pages = 2 } = {}) {
  const leads = [];
  const seen = new Set();
  let nextUrl = `${ENDPOINT}?limit=${PAGE}`; // follow the API's links.next cursor
  let raw = 0;

  for (let p = 0; p < pages && leads.length < limit && nextUrl; p++) {
    let data;
    try {
      data = await fetchJson(nextUrl, {}, 20000);
    } catch (e) {
      console.warn('[findtender] page failed', p, String(e?.message || e));
      break;
    }
    const releases = data?.releases || [];
    raw += releases.length;
    if (!releases.length) break;
    nextUrl = data?.links?.next || '';

    for (const r of releases) {
      if (leads.length >= limit) break;
      const ocid = clean(r.ocid || r.id);
      const buyer = clean(r.buyer?.name) || 'Unknown buyer';
      const tender = r.tender || {};
      const title = clean(tender.title) || clean(r.title) || 'Public contract notice';
      if (!ocid) continue;
      const id = `FT:${ocid}:${clean(tender.id || r.id)}`;
      if (seen.has(id)) continue;
      seen.add(id);

      const date = clean(String(r.date || '').slice(0, 10)) || today();
      const value = tender.value?.amount || tender.value?.amountGross;
      const currency = clean(tender.value?.currency);
      const deadline = clean(String(tender.tenderPeriod?.endDate || '').slice(0, 10));
      const desc = clean(tender.description).slice(0, 160);

      const parts = [title];
      if (value) parts.push(`Value: ${value}${currency ? ' ' + currency : ''}`);
      if (deadline) parts.push(`Deadline: ${deadline}`);
      if (desc) parts.push(desc);

      const url = `https://www.find-tender.service.gov.uk/Search/Results?keywords=${encodeURIComponent(clean(tender.id || buyer).slice(0, 60))}`;
      const { email, name: contactName } = pickEmail(r.parties);
      const contacts = [];
      if (email) contacts.push({ type: 'Email', value: email, src: 'Find a Tender', method: 'Public notice' });
      contacts.push({ type: 'Website', value: url, src: 'Find a Tender', method: 'Public notice' });

      leads.push({
        co: buyer,
        region: clean(r.buyer?.address?.addressCountry) || 'UK',
        country: 'UK',
        agent: buyer,
        signal: 'Public procurement notice',
        date,
        intentUrl: `findtender://notice/${id}`,
        snippet: truncate(`${buyer} | UK | ${parts.join(' · ')}`),
        source_name: 'TED', // grouped with procurement signals in the UI
        score: 82,
        tier: 'actionable',
        cred: 'high',
        contacts,
      });
    }

  }

  return { leads, raw, note: `findtender pages=${pages}` };
}

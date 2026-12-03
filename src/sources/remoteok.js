// RemoteOK public JSON API — free, keyless.
// GET https://remoteok.com/api  (first element is a legal notice, skip it)
// Terms: attribute "Remote OK" with a link — we keep the source name and URL in every lead.

import { clean, today, truncate, fetchJson, isRoleMailbox } from '../utils.js';

const COMMERCIAL = /sales|account executive|business development|growth|marketing|partnership|customer success|supply chain|procurement/i;

export async function grabRemoteOk({ limit = 40 } = {}) {
  const data = await fetchJson('https://remoteok.com/api', {
    headers: { 'user-agent': 'LeadsAI/1.0 (+https://remoteok.com)' },
  }, 30000);
  const rows = Array.isArray(data) ? data.slice(1) : [];
  const leads = [];
  for (const j of rows) {
    if (leads.length >= limit) break;
    const position = clean(j.position || j.title);
    const company = clean(j.company);
    if (!company || !position) continue;
    if (!COMMERCIAL.test(position) && !COMMERCIAL.test((j.tags || []).join(' '))) continue;
    const id = clean(j.id || j.url || company + position);
    const url = clean(j.url) || `https://remoteok.com/remote-jobs/${encodeURIComponent(id)}`;
    const date = clean(String(j.date || '')).slice(0, 10) || today();
    const location = clean(j.location) || 'Remote';
    const contacts = [{ type: 'Website', value: url, src: 'Remote OK', method: 'Public job posting' }];
    if (j.email && String(j.email).includes('@') && isRoleMailbox(j.email)) {
      contacts.push({ type: 'Email', value: clean(j.email), src: 'Remote OK', method: 'Public job posting' });
    }
    leads.push({
      co: company,
      region: location,
      country: 'REMOTE',
      agent: company,
      signal: `Hiring: ${position}`,
      date,
      intentUrl: `remoteok://job/${id}`,
      snippet: truncate(`${company} | ${location} | Hiring ${position} · Source: Remote OK · ${url}`),
      source_name: 'Job board',
      score: 62,
      tier: 'actionable',
      cred: 'high',
      contacts,
    });
  }
  return { leads, raw: rows.length };
}

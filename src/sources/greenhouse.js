// Greenhouse public job boards — free, keyless JSON.
// GET https://boards-api.greenhouse.io/v1/boards/<token>/jobs
// Hiring for commercial roles = expansion / outreach signal.

import { clean, today, truncate, fetchJson } from '../utils.js';

const BOARDS = [
  ['datadog', 'Datadog', 'USA'],
  ['figma', 'Figma', 'USA'],
  ['stripe', 'Stripe', 'USA'],
  ['shopify', 'Shopify', 'CAN'],
  ['airbnb', 'Airbnb', 'USA'],
  ['coinbase', 'Coinbase', 'USA'],
  ['doordash', 'DoorDash', 'USA'],
  ['instacart', 'Instacart', 'USA'],
];

const COMMERCIAL = /sales|account executive|business development|partnership|procurement|supply chain|marketing|customer success|merchandising/i;

export async function grabGreenhouse({ limit = 40, perBoard = 6 } = {}) {
  const leads = [];
  for (const [token, company, country] of BOARDS) {
    if (leads.length >= limit) break;
    let data;
    try {
      data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`, {}, 20000);
    } catch {
      continue; // one dead board must not kill the run
    }
    const jobs = (data?.jobs || []).filter(j => COMMERCIAL.test(j?.title || ''));
    for (const j of jobs.slice(0, perBoard)) {
      if (leads.length >= limit) break;
      const id = clean(j.id);
      const title = clean(j.title);
      if (!id || !title) continue;
      const loc = clean(j?.location?.name) || country;
      const url = clean(j.absolute_url) || `https://boards.greenhouse.io/${token}/jobs/${id}`;
      const date = clean(String(j.updated_at || '')).slice(0, 10) || today();
      leads.push({
        co: company,
        region: loc,
        country,
        agent: company,
        signal: `Hiring: ${title}`,
        date,
        intentUrl: `greenhouse://job/${token}/${id}`,
        snippet: truncate(`${company} | ${loc} | Hiring ${title} · ${url}`),
        source_name: 'Career page',
        score: 68,
        tier: 'actionable',
        cred: 'high',
        contacts: [{ type: 'Website', value: url, src: 'Career page', method: 'Public job posting' }],
      });
    }
  }
  return { leads, raw: leads.length };
}

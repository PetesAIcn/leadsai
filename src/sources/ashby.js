// Ashby public job boards — free, keyless JSON.
// GET https://api.ashbyhq.com/posting-api/job-board/<token>
// Hiring for commercial roles = expansion / outreach signal.
// Replaces the OSM/Overpass source, whose public endpoints are unreliable
// from Workers and frequently rate-limited.

import { clean, today, truncate, fetchJson } from '../utils.js';

// Companies known to publish public Ashby boards. Failed boards are skipped.
const BOARDS = [
  ['notion', 'Notion', 'USA'],
  ['vercel', 'Vercel', 'USA'],
  ['supabase', 'Supabase', 'USA'],
  ['linear', 'Linear', 'USA'],
  ['perplexity', 'Perplexity', 'USA'],
  ['ramp', 'Ramp', 'USA'],
  ['brex', 'Brex', 'USA'],
  ['webflow', 'Webflow', 'USA'],
  ['replicate', 'Replicate', 'USA'],
  ['cohere', 'Cohere', 'CAN'],
  ['elevenlabs', 'ElevenLabs', 'USA'],
  ['figma', 'Figma', 'USA'],
  ['stripe', 'Stripe', 'USA'],
  ['cloudflare', 'Cloudflare', 'USA'],
];

const COMMERCIAL = /sales|account executive|business development|partnership|procurement|supply chain|marketing|customer success|growth|merchandising|solutions engineer|solutions architect/i;

export async function grabAshby({ limit = 250, perBoard = 30 } = {}) {
  const leads = [];
  for (const [token, company, country] of BOARDS) {
    if (leads.length >= limit) break;
    let data;
    try {
      data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${token}`, {}, 15000);
    } catch {
      continue; // one dead board must not kill the run
    }
    const jobs = (data?.jobs || []).filter(j => COMMERCIAL.test(j?.title || ''));
    for (const j of jobs.slice(0, perBoard)) {
      if (leads.length >= limit) break;
      const id = clean(j.id || j.jobId);
      const title = clean(j.title);
      if (!id || !title) continue;
      const loc = clean(j.location || j.secondaryLocations?.[0]?.location) || country;
      const url = clean(j.jobUrl || j.applyUrl) || `https://jobs.ashbyhq.com/${token}/${id}`;
      const date = clean(String(j.publishedAt || j.updatedAt || '').slice(0, 10)) || today();
      leads.push({
        co: company,
        region: loc,
        country,
        agent: company,
        signal: `Hiring: ${title}`,
        date,
        intentUrl: `ashby://job/${token}/${id}`,
        snippet: truncate(`${company} | ${loc} | Hiring ${title} · ${url}`),
        source_name: 'Career page',
        score: 68,
        tier: 'actionable',
        cred: 'high',
        contacts: [{ type: 'Website', value: url, src: 'Ashby', method: 'Public job posting' }],
      });
    }
  }
  return { leads, raw: leads.length };
}

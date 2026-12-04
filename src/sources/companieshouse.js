// UK Companies House — the official company register, free API key.
//
// The free-text /search/companies endpoint returns anything that resembles a
// name, so it is useless for "wholesalers of drinks". The advanced search
// endpoint filters by SIC 2007 code, which is exactly the trade category:
// 46341 soft drinks & mineral water, 46342 wine/beer/spirits, 46390
// non-specialised food-beverage-tobacco, 46370 coffee/tea/cocoa.
//
// Like the French register, this carries no mailbox: the contact field points at
// the official company page (name, number, address, status, incorporation date)
// and the signal says the contact is not published.

const BASE = 'https://api.company-information.service.gov.uk';
const PER_PAGE = 50;
const PAGES_PER_SECTOR = 10; // 500 companies per sector before wrapping

export const CH_SECTORS = [
  { code: '46342', label: 'Wine, beer & spirits wholesale' },
  { code: '46341', label: 'Soft drinks & mineral water wholesale' },
  { code: '46390', label: 'Food, beverage & tobacco wholesale' },
  { code: '46370', label: 'Coffee, tea, cocoa & spices wholesale' },
];

async function getSetting(db, key) {
  try {
    const row = await db.prepare('SELECT v FROM settings WHERE k = ?').bind(key).first();
    return row ? row.v : '';
  } catch { return ''; }
}
async function setSetting(db, key, value) {
  try {
    await db.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
      .bind(key, value).run();
  } catch { /* non-fatal */ }
}

function basicAuth(key) {
  // Workers has btoa; the password part is empty by spec.
  return 'Basic ' + btoa(String(key) + ':');
}

async function searchSic(apiKey, sic, startIndex) {
  const url = `${BASE}/advanced-search/companies?sic_codes=${sic}`
    + `&company_status=active&size=${PER_PAGE}&start_index=${startIndex}`;
  const r = await fetch(url, { headers: { Authorization: basicAuth(apiKey), Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Companies House HTTP ${r.status}`);
  return r.json();
}

function leadFromCompany(item, sector) {
  const co = String(item.company_name || '').trim();
  if (!co) return null;
  const number = String(item.company_number || '').trim();
  if (!number) return null;
  const addr = item.registered_office_address || {};
  const where = [addr.locality, addr.region, addr.postal_code].filter(Boolean).join(', ');
  const formed = String(item.date_of_creation || '').slice(0, 10);
  const page = `https://find-and-update.company-information.service.gov.uk/company/${number}`;
  return {
    co,
    region: where || 'United Kingdom',
    country: 'GBR',
    agent: '',
    signal: `UK register · ${sector.label} · contact not published`,
    snippet: [co, `No. ${number}`, where, formed ? `incorporated ${formed}` : '', item.company_status]
      .filter(Boolean).join(' | '),
    source_name: 'Companies House',
    intent_url: page,
    contacts: [{ type: 'Website', value: page, src: 'Companies House', lv: 'high', status: 'verified' }],
    date: '',
  };
}

// ---- No-key path: the public advanced-search page ---------------------------
// Same register, same SIC filter, no credentials: the site's own results page
// (20 companies per page, HTML). Used only while CH_API_KEY is absent, at one
// run per day, so the request volume stays trivial.
const WEB_BASE = 'https://find-and-update.company-information.service.gov.uk';
const WEB_PAGES = 100;

function decodeEntities(t) {
  return String(t || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function parseResults(html, sector) {
  const out = [];
  // Each company is one table cell; split on the cell so fields stay together.
  const cells = html.split('govuk-table__cell').slice(1);
  for (const cell of cells) {
    const num = (cell.match(/\/company\/([A-Za-z0-9]+)/) || [])[1];
    if (!num) continue;
    const nameRaw = (cell.match(/<a class="govuk-link" href=\/company\/[A-Za-z0-9]+[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '';
    const co = decodeEntities(nameRaw.replace(/<span[^>]*>[\s\S]*?<\/span>/g, ''));
    if (!co) continue;
    const lis = [...cell.matchAll(/<li>([^<]*)<\/li>/g)].map(m => decodeEntities(m[1])).filter(Boolean);
    const status = decodeEntities((cell.match(/govuk-!-font-weight-bold">([^<]*)/) || [])[1] || '');
    const addr = lis.find(v => /\b[A-Z]{1,2}\d{1,2}[A-Z]?\s?\d[A-Z]{2}\b/.test(v)) || lis.find(v => /England|Wales|Scotland|Northern Ireland/.test(v)) || '';
    const inc = (lis.find(v => /Incorporated on/.test(v)) || '').replace(/^.*Incorporated on/, 'incorporated');
    const page = `${WEB_BASE}/company/${num}`;
    out.push({
      co,
      region: addr.slice(0, 80) || 'United Kingdom',
      country: 'GBR',
      agent: '',
      signal: `UK register · ${sector.label} · contact not published`,
      snippet: [co, `No. ${num}`, addr, inc, status].filter(Boolean).join(' | '),
      source_name: 'Companies House',
      intent_url: page,
      contacts: [{ type: 'Website', value: page, src: 'Companies House', lv: 'high', status: 'verified' }],
      date: '',
    });
  }
  return out;
}

async function grabWeb(db, { limit = 40, page: forcedPage = 0 } = {}) {
  let idx = parseInt(await getSetting(db, 'ch_web_idx') || '0', 10) || 0;
  // Forced page (1-based) re-reads a known page without moving the cursor.
  const forced = Number.isFinite(forcedPage) && forcedPage > 0 ? forcedPage : 0;
  const slots = CH_SECTORS.length * WEB_PAGES;
  const start = idx % slots;
  const sector = forced ? CH_SECTORS[Math.floor(start / WEB_PAGES)] : CH_SECTORS[Math.floor(start / WEB_PAGES)];
  let page = forced ? forced - 1 : start % WEB_PAGES;
  const startPage = page + 1;
  const leads = [];
  const seen = new Set();
  let raw = 0;
  for (let step = 0; step < 2 && leads.length < limit; step++) {
    const url = `${WEB_BASE}/advanced-search/get-results?sicCodes=${sector.code}&status=active&page=${page + 1}`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html',
      },
    });
    if (!r.ok) throw new Error(`Companies House page HTTP ${r.status}`);
    const html = await r.text();
    const rows = parseResults(html, sector);
    raw += rows.length;
    for (const l of rows) {
      if (leads.length >= limit) break;
      if (seen.has(l.intent_url)) continue;
      seen.add(l.intent_url);
      leads.push(l);
    }
    page = (page + 1) % WEB_PAGES;
    if (!rows.length) break;
  }
  if (!forced) {
    await setSetting(db, 'ch_web_idx', String((Math.floor(start / WEB_PAGES) * WEB_PAGES + page) % slots));
  }
  return { leads, raw, note: `web SIC ${sector.code} p${startPage}` };
}

export async function grabCompaniesHouse(db, env, { limit = 50, page = 0 } = {}) {
  const apiKey = env && env.CH_API_KEY;
  // The register is public either way; the API is only the structured path.
  if (!apiKey) return grabWeb(db, { limit: Math.min(limit, 40), page });

  let idx = parseInt(await getSetting(db, 'ch_idx') || '0', 10) || 0;
  const slots = CH_SECTORS.length * PAGES_PER_SECTOR;
  const start = idx % slots;
  const sector = CH_SECTORS[Math.floor(start / PAGES_PER_SECTOR)];
  const pageNo = start % PAGES_PER_SECTOR;

  const leads = [];
  const seen = new Set();
  let raw = 0;
  let nextPage = pageNo;

  // One page is 50 companies; walk forward until the limit is met so a run is
  // never limited to a single page of a sector.
  for (let step = 0; step < 2 && leads.length < limit; step++) {
    const data = await searchSic(apiKey, sector.code, nextPage * PER_PAGE);
    const items = data.items || [];
    raw += items.length;
    for (const item of items) {
      if (leads.length >= limit) break;
      const lead = leadFromCompany(item, sector);
      if (!lead || seen.has(lead.intent_url)) continue;
      seen.add(lead.intent_url);
      leads.push(lead);
    }
    nextPage = (nextPage + 1) % PAGES_PER_SECTOR;
  }

  await setSetting(db, 'ch_idx', String((Math.floor(start / PAGES_PER_SECTOR) * PAGES_PER_SECTOR + nextPage) % slots));
  const note = `SIC ${sector.code} page ${pageNo}`;
  return { leads, raw, note };
}

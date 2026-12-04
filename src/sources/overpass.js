// OpenStreetMap POI via public Overpass API — free, keyless.
// Two entry points share the same racing fetcher:
//   grabOsm       - local businesses in seven global cities (phone / website tags)
//   grabDirectory - trade businesses: wholesalers, importers, distributors, and
//                   beverage/food traders across 20 European cities, walked by a
//                   city × sector cursor so runs never repeat the same slice.
// Public instances are chronically overloaded, so every query races all mirrors.

import { clean, today, truncate, fetchJson, hashToken } from '../utils.js';
import { getSetting, setSetting } from '../db.js';

const CITIES = [
  { name: 'London', lat: 51.5074, lon: -0.1278, country: 'GBR' },
  { name: 'Berlin', lat: 52.5200, lon: 13.4050, country: 'DEU' },
  { name: 'Paris', lat: 48.8566, lon: 2.3522, country: 'FRA' },
  { name: 'Amsterdam', lat: 52.3676, lon: 4.9041, country: 'NLD' },
  { name: 'Toronto', lat: 43.6532, lon: -79.3832, country: 'CAN' },
  { name: 'Sydney', lat: -33.8688, lon: 151.2093, country: 'AUS' },
  { name: 'New York', lat: 40.7128, lon: -74.0060, country: 'USA' },
];

function queryFor(city, limit) {
  const r = 5000;
  return `[out:json][timeout:25];(
    node["shop"~"supermarket|convenience|bakery"]["name"]["phone"](${r},${city.lat},${city.lon});
    node["amenity"~"cafe|restaurant"]["name"]["phone"](${r},${city.lat},${city.lon});
    node["shop"]["name"]["contact:phone"](${r},${city.lat},${city.lon});
  );out center ${limit};`;
}

export async function grabOsm(db, { limit = 60 } = {}) {
  let idx = 0;
  try { idx = parseInt(await getSetting(db, 'osm_city_idx') || '0', 10) || 0; } catch { idx = 0; }
  const city = CITIES[idx % CITIES.length];
  const ql = queryFor(city, Math.min(Math.max(limit, 1), 100));

  const data = await overpassFetch(ql, 16000);
  const lastErr = data ? '' : 'all mirrors busy or unavailable';
  try { await setSetting(db, 'osm_city_idx', String((idx + 1) % CITIES.length)); } catch { /* non-fatal */ }
  if (!data) return { leads: [], raw: 0, note: `Overpass unavailable: ${lastErr}` };

  const leads = [];
  for (const el of data?.elements || []) {
    if (leads.length >= limit) break;
    const t = el.tags || {};
    const co = clean(t.name);
    const phone = clean(t.phone || t['contact:phone'] || '');
    if (!co || !phone) continue;
    const address = [t['addr:housenumber'], t['addr:street'], t['addr:city'], t['addr:postcode']]
      .map(clean).filter(Boolean).join(' ') || city.name;
    const category = clean(t.shop || t.amenity || 'local business');
    const lat = el.lat ?? el.center?.lat ?? null;
    const lon = el.lon ?? el.center?.lon ?? null;
    const website = clean(t.website || t['contact:website'] || '');
    const contacts = [{ type: 'Phone', value: phone, src: 'OSM', method: 'Public business listing' }];
    if (website) contacts.push({ type: 'Website', value: website, src: 'OSM', method: 'Public business listing' });
    const token = `${el.type || 'node'}-${el.id || hashToken(co + phone)}`;
    leads.push({
      co,
      region: address,
      country: city.country,
      agent: co,
      signal: 'Local business · public listing',
      date: today(),
      intentUrl: `osm://${token}`,
      snippet: truncate(`${co} | ${address} | ${category} · Public business listing`),
      source_name: 'OpenStreetMap',
      score: 60,
      tier: 'actionable',
      cred: 'high',
      lat, lon,
      contacts,
    });
  }
  return { leads, raw: (data?.elements || []).length, note: `city=${city.name}` };
}

// ---- Company directory: importers, wholesalers, distributors -----------------
// The pool's weak spot is "who actually trades the goods" — TED only lists who
// buys via public tender. OpenStreetMap carries real trade businesses with
// website / phone / role-mailbox tags, so this source turns that into prospects.
// Free, keyless, same Overpass API; a cursor walks city × sector so each run
// covers a different slice instead of re-reading one street.

const DIR_CITIES = [
  { name: 'Berlin', lat: 52.5200, lon: 13.4050, country: 'DEU' },
  { name: 'Hamburg', lat: 53.5511, lon: 9.9937, country: 'DEU' },
  { name: 'Munich', lat: 48.1351, lon: 11.5820, country: 'DEU' },
  { name: 'Amsterdam', lat: 52.3676, lon: 4.9041, country: 'NLD' },
  { name: 'Rotterdam', lat: 51.9244, lon: 4.4777, country: 'NLD' },
  { name: 'Antwerp', lat: 51.2194, lon: 4.4025, country: 'BEL' },
  { name: 'Brussels', lat: 50.8503, lon: 4.3517, country: 'BEL' },
  { name: 'Paris', lat: 48.8566, lon: 2.3522, country: 'FRA' },
  { name: 'Lyon', lat: 45.7640, lon: 4.8357, country: 'FRA' },
  { name: 'Milan', lat: 45.4642, lon: 9.1900, country: 'ITA' },
  { name: 'Madrid', lat: 40.4168, lon: -3.7038, country: 'ESP' },
  { name: 'Barcelona', lat: 41.3874, lon: 2.1686, country: 'ESP' },
  { name: 'Prague', lat: 50.0755, lon: 14.4378, country: 'CZE' },
  { name: 'Warsaw', lat: 52.2297, lon: 21.0122, country: 'POL' },
  { name: 'Vienna', lat: 48.2082, lon: 16.3738, country: 'AUT' },
  { name: 'Zurich', lat: 47.3769, lon: 8.5417, country: 'CHE' },
  { name: 'Copenhagen', lat: 55.6761, lon: 12.5683, country: 'DNK' },
  { name: 'Stockholm', lat: 59.3293, lon: 18.0686, country: 'SWE' },
  { name: 'London', lat: 51.5074, lon: -0.1278, country: 'GBR' },
  { name: 'Dublin', lat: 53.3498, lon: -6.2603, country: 'IRL' },
];

// Name patterns are written in the local trade languages on purpose: an importer
// in Antwerp is "Groothandel", in Lyon "Grossiste", in Madrid "Mayorista".
const DIR_SECTORS = [
  {
    id: 'wholesale',
    signal: 'Wholesale trade · public business listing',
    ql: (lat, lon, r) => `node["shop"="wholesale"]["name"](around:${r},${lat},${lon});`,
  },
  {
    id: 'importer',
    signal: 'Importer / distributor · public business listing',
    ql: (lat, lon, r) => `node["name"~"Import|Großhandel|Grosshandel|Groothandel|Grossiste|Distributeur|Distributie|Mayorista|Wholesale|Export",i](around:${r},${lat},${lon});`,
  },
  {
    id: 'beverage',
    signal: 'Beverage trade · public business listing',
    ql: (lat, lon, r) => `node["shop"~"beverages|wine|liquor|alcohol"]["name"]["contact:email"](around:${r},${lat},${lon});`,
  },
  {
    id: 'food',
    signal: 'Food trade · public business listing',
    ql: (lat, lon, r) => `node["shop"~"food|cheese|deli|confectionery|greengrocer"]["name"]["contact:email"](around:${r},${lat},${lon});`,
  },
];

const RADIUS = 15000;
const PER_RUN = 2; // two city×sector slices per run, fetched in parallel

// Public Overpass instances are chronically overloaded (a full query queue,
// or an instance whose database never loaded). Racing every mirror at once and
// taking the first parsed answer is both faster and far more reliable than
// walking them one by one: wall clock is the fastest mirror, not the sum.
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

async function overpassFetch(ql, timeoutMs = 14000) {
  const attempts = MIRRORS.map(async ep => {
    const data = await fetchJson(ep, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'LeadsAI/1.0 (ai@leadsai.cc)' },
      body: 'data=' + encodeURIComponent(ql),
    }, timeoutMs);
    if (!data || !Array.isArray(data.elements)) throw new Error('not an Overpass payload');
    return data;
  });
  try {
    // Promise.any resolves with the first fulfilled attempt.
    return await Promise.any(attempts);
  } catch {
    return null;
  }
}

function leadFromElement(el, city, sector) {
  const t = el.tags || {};
  const co = clean(t.name);
  if (!co) return null;
  const email = clean(t['contact:email'] || t.email || '');
  const phone = clean(t.phone || t['contact:phone'] || '');
  const website = clean(t.website || t['contact:website'] || '');
  if (!email && !phone && !website) return null;

  const address = [t['addr:housenumber'], t['addr:street'], t['addr:city'], t['addr:postcode']]
    .map(clean).filter(Boolean).join(' ') || city.name;
  const category = clean(t.shop || t.office || t.craft || sector.id);
  const contacts = [];
  if (email) contacts.push({ type: 'Email', value: email, src: 'OSM', method: 'Public business listing' });
  if (phone) contacts.push({ type: 'Phone', value: phone, src: 'OSM', method: 'Public business listing' });
  if (website) contacts.push({ type: 'Website', value: website, src: 'OSM', method: 'Public business listing' });

  return {
    co,
    region: address,
    country: city.country,
    agent: co,
    signal: sector.signal,
    date: today(),
    intentUrl: `osm://${el.type || 'node'}-${el.id}`,
    snippet: truncate(`${co} | ${address} | ${category} · ${sector.signal}`),
    // "OpenStreetMap" keeps this in the prospect class (verified business entity).
    source_name: 'OpenStreetMap',
    score: 62,
    tier: 'actionable',
    cred: 'medium',
    lat: el.lat ?? el.center?.lat ?? null,
    lon: el.lon ?? el.center?.lon ?? null,
    contacts,
  };
}

export async function grabDirectory(db, { limit = 40 } = {}) {
  let idx = 0;
  try { idx = parseInt(await getSetting(db, 'dir_idx') || '0', 10) || 0; } catch { idx = 0; }
  const slices = [];
  for (let i = 0; i < PER_RUN; i++) {
    const n = (idx + i) % (DIR_CITIES.length * DIR_SECTORS.length);
    slices.push({
      city: DIR_CITIES[Math.floor(n / DIR_SECTORS.length)],
      sector: DIR_SECTORS[n % DIR_SECTORS.length],
    });
  }
  try { await setSetting(db, 'dir_idx', String((idx + PER_RUN) % (DIR_CITIES.length * DIR_SECTORS.length))); } catch { /* non-fatal */ }

  const results = await Promise.all(slices.map(s =>
    overpassFetch(`[out:json][timeout:20];${s.sector.ql(s.city.lat, s.city.lon, RADIUS)}out center 60;`, 16000)
      .then(data => ({ slice: s, data }))
      .catch(() => ({ slice: s, data: null }))
  ));

  const leads = [];
  const seen = new Set();
  for (const { slice, data } of results) {
    for (const el of data?.elements || []) {
      if (leads.length >= limit) break;
      const lead = leadFromElement(el, slice.city, slice.sector);
      if (!lead || seen.has(lead.intentUrl)) continue;
      seen.add(lead.intentUrl);
      leads.push(lead);
    }
  }
  let note = slices.map(s => `${s.city.name}/${s.sector.id}`).join(' ');
  let raw = results.reduce((n, r) => n + (r.data?.elements || []).length, 0);

  // Overpass is unreliable enough that a run can legitimately return nothing.
  // The official register then tops the list up so the directory source never
  // finishes empty-handed.
  if (leads.length < Math.min(limit, 15)) {
    const extra = await grabFrRegistry(db, { limit: limit - leads.length }).catch(() => null);
    if (extra) {
      for (const l of extra.leads) {
        if (leads.length >= limit) break;
        if (seen.has(l.intentUrl)) continue;
        seen.add(l.intentUrl);
        leads.push(l);
      }
      raw += extra.raw;
      note += ` +FR ${extra.note}`;
    }
  }
  return { leads, raw, note };
}

// ---- Official company register (France, free, keyless) ----------------------
// Overpass is the only free source that carries phone/website tags, but its
// public instances go down for hours. This register is the stable floor: every
// active French company with a wholesale NAF code, straight from
// recherche-entreprises.api.gouv.fr. It has no mailbox, so the contact field
// carries the official register page (name, SIREN, address, headcount) and the
// signal says the contact is not published — nothing is invented.
const FR_NAF = [
  { code: '46.34Z', label: 'Wholesale of beverages' },
  { code: '46.39Z', label: 'Non-specialised wholesale of food, beverages, tobacco' },
  { code: '46.38Z', label: 'Wholesale of other food' },
  { code: '46.37Z', label: 'Wholesale of coffee, tea, cocoa and spices' },
  { code: '46.36Z', label: 'Wholesale of sugar, chocolate and confectionery' },
  { code: '46.33Z', label: 'Wholesale of dairy products and eggs' },
];
const FR_API = 'https://recherche-entreprises.api.gouv.fr/search';
const FR_PER_PAGE = 25;
const FR_MAX_PAGE = 40;

export async function grabFrRegistry(db, { limit = 20 } = {}) {
  let idx = 0;
  try { idx = parseInt(await getSetting(db, 'fr_idx') || '0', 10) || 0; } catch { idx = 0; }
  const slot = idx % (FR_NAF.length * FR_MAX_PAGE);
  const naf = FR_NAF[Math.floor(slot / FR_MAX_PAGE)];
  const page = (slot % FR_MAX_PAGE) + 1;
  try { await setSetting(db, 'fr_idx', String((slot + 1) % (FR_NAF.length * FR_MAX_PAGE))); } catch { /* non-fatal */ }

  const url = `${FR_API}?activite_principale=${encodeURIComponent(naf.code)}&page=${page}&per_page=${FR_PER_PAGE}`;
  let data = null;
  let err = '';
  for (let attempt = 0; attempt < 2 && !data; attempt++) {
    try {
      data = await fetchJson(url, { headers: { 'user-agent': 'LeadsAI/1.0 (ai@leadsai.cc)' } }, 20000);
    } catch (e) { err = String(e?.message || e).slice(0, 80); }
  }
  if (!data) return { leads: [], raw: 0, note: `${naf.code} p${page} unavailable: ${err}` };

  const leads = [];
  for (const r of data.results || []) {
    if (leads.length >= limit) break;
    if (r.etat_administratif && r.etat_administratif !== 'A') continue;
    const co = clean(r.nom_complet || r.nom_raison_sociale || '');
    if (!co) continue;
    const siren = clean(r.siren || '');
    const sj = r.siege || {};
    const address = clean([sj.adresse, sj.code_postal, sj.libelle_commune].filter(Boolean).join(' '));
    const size = clean(r.tranche_effectif_salarie || r.complements?.tranche_effectif_salarie || '');
    const humans = clean(r.complements?.tranche_effectif_salarie || '') || size;
    leads.push({
      co,
      region: address || sj.libelle_commune || 'France',
      country: 'FRA',
      agent: co,
      signal: `${naf.label} · registered legal entity (contact not published)`,
      date: today(),
      intentUrl: siren ? `siren://${siren}` : `frname://${co}`,
      snippet: truncate(`${co} | ${address || 'France'} | SIREN ${siren || 'n/a'}${humans ? ' | staff ' + humans : ''} · ${naf.label}`),
      // "Business registry" is one of the prospect markers in classify.js.
      source_name: 'Business registry',
      score: 55,
      tier: 'actionable',
      cred: 'medium',
      lat: null,
      lon: null,
      contacts: siren ? [{
        // Stored as Website so it survives the role-contact filter and shows as
        // a clickable public page: the official register entry for this SIREN.
        type: 'Website',
        value: `https://annuaire-entreprises.data.gouv.fr/entreprise/${siren}`,
        src: 'INSEE RNE',
        method: 'Official company register',
      }] : [],
    });
  }
  return { leads, raw: (data.results || []).length, note: `${naf.code} p${page}` };
}

// OpenStreetMap POI via public Overpass API — free, keyless.
// POST https://overpass-api.de/api/interpreter  data=<Overpass QL>
// Returns real local businesses with phone / address / coordinates.
// NOTE: public instances are rate-limited; this source is one dedicated daily Cron,
// and any failure is isolated from the other three sources.

import { clean, today, truncate, fetchJson, hashToken } from '../utils.js';
import { getSetting, setSetting } from '../db.js';

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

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

  let data = null;
  let lastErr = '';
  for (const endpoint of ENDPOINTS) {
    try {
      data = await fetchJson(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'LeadsAI/1.0' },
        body: 'data=' + encodeURIComponent(ql),
      }, 40000);
      break;
    } catch (e) {
      lastErr = String(e?.message || e).slice(0, 120);
    }
  }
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

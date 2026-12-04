// Lead classification for the English edition.
// buyer=3 (public procurement), prospect=2 (verified business entity),
// hiring=2 (expansion signal), neutral=1, seller=0.

const BUYER_SRC = /TED|Public procurement|Procurement notice/i;
const PROSPECT_SRC = /OpenStreetMap|Business registry|Company directory|Companies House/i;
const HIRING_SRC = /Career page|Job board|Hiring/i;

export function classify(sourceName = '', signal = '', snippet = '') {
  const src = String(sourceName || '');
  const text = `${signal || ''} ${snippet || ''}`;
  if (BUYER_SRC.test(src) || /procurement|tender|bid|request for proposal/i.test(text)) {
    return { classification: 'buyer', class_quality: 3, label: 'Buyer signal' };
  }
  if (PROSPECT_SRC.test(src)) {
    return { classification: 'prospect', class_quality: 2, label: 'Business prospect' };
  }
  if (HIRING_SRC.test(src) || /hiring|recruiting|job opening/i.test(text)) {
    return { classification: 'hiring', class_quality: 2, label: 'Hiring signal' };
  }
  return { classification: 'neutral', class_quality: 1, label: 'Neutral' };
}

export function matchProfile(lead, profile) {
  let p = profile;
  if (typeof p === 'string') {
    try { p = JSON.parse(p || '{}'); } catch { p = {}; }
  }
  const kws = (p?.keywords || []).map(x => String(x).toLowerCase()).filter(Boolean);
  const countries = (p?.countries || []).map(x => String(x).toUpperCase()).filter(Boolean);
  const text = `${lead.co || ''} ${lead.signal || ''} ${lead.snippet || ''}`.toLowerCase();
  const country = String(lead.country || '').toUpperCase();
  const kwHit = !kws.length || kws.some(k => text.includes(k));
  const countryHit = !countries.length || countries.some(c => country.includes(c));
  return kwHit && countryHit;
}

// A worker profile is a plain substring filter over the shared pool, so a
// keyword with no matching rows silently mines nothing. This reports per-keyword
// hit counts so the hire form can warn before credits are spent.
export function countKeywords(leads, keywords) {
  const out = [];
  for (const k of keywords || []) {
    const kk = String(k || '').toLowerCase().trim();
    if (!kk) continue;
    let n = 0;
    for (const L of leads) {
      const text = `${L.co || ''} ${L.signal || ''} ${L.snippet || ''}`.toLowerCase();
      if (text.includes(kk)) n += 1;
    }
    out.push({ keyword: k, hits: n });
  }
  return out;
}

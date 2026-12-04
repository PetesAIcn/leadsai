// Country names in Chinese/English (and ISO-2) → the ISO-3 codes the pool uses.
// A worker form should accept "德国", "Germany" or "DE" and still filter correctly.

const ROWS = [
  ['DEU', '德国', 'Germany', 'DE'],
  ['FRA', '法国', 'France', 'FR'],
  ['NLD', '荷兰', 'Netherlands', 'NL'],
  ['BEL', '比利时', 'Belgium', 'BE'],
  ['LUX', '卢森堡', 'Luxembourg', 'LU'],
  ['AUT', '奥地利', 'Austria', 'AT'],
  ['CHE', '瑞士', 'Switzerland', 'CH'],
  ['ITA', '意大利', 'Italy', 'IT'],
  ['ESP', '西班牙', 'Spain', 'ES'],
  ['PRT', '葡萄牙', 'Portugal', 'PT'],
  ['GBR', '英国', 'United Kingdom', 'GB'],
  ['IRL', '爱尔兰', 'Ireland', 'IE'],
  ['DNK', '丹麦', 'Denmark', 'DK'],
  ['SWE', '瑞典', 'Sweden', 'SE'],
  ['NOR', '挪威', 'Norway', 'NO'],
  ['FIN', '芬兰', 'Finland', 'FI'],
  ['ISL', '冰岛', 'Iceland', 'IS'],
  ['POL', '波兰', 'Poland', 'PL'],
  ['CZE', '捷克', 'Czechia', 'CZ'],
  ['SVK', '斯洛伐克', 'Slovakia', 'SK'],
  ['HUN', '匈牙利', 'Hungary', 'HU'],
  ['ROU', '罗马尼亚', 'Romania', 'RO'],
  ['BGR', '保加利亚', 'Bulgaria', 'BG'],
  ['GRC', '希腊', 'Greece', 'GR'],
  ['HRV', '克罗地亚', 'Croatia', 'HR'],
  ['SVN', '斯洛文尼亚', 'Slovenia', 'SI'],
  ['SRB', '塞尔维亚', 'Serbia', 'RS'],
  ['EST', '爱沙尼亚', 'Estonia', 'EE'],
  ['LVA', '拉脱维亚', 'Latvia', 'LV'],
  ['LTU', '立陶宛', 'Lithuania', 'LT'],
  ['UKR', '乌克兰', 'Ukraine', 'UA'],
  ['TUR', '土耳其', 'Turkey', 'TR'],
  ['RUS', '俄罗斯', 'Russia', 'RU'],
  ['USA', '美国', 'United States', 'US'],
  ['CAN', '加拿大', 'Canada', 'CA'],
  ['MEX', '墨西哥', 'Mexico', 'MX'],
  ['BRA', '巴西', 'Brazil', 'BR'],
  ['ARG', '阿根廷', 'Argentina', 'AR'],
  ['CHL', '智利', 'Chile', 'CL'],
  ['COL', '哥伦比亚', 'Colombia', 'CO'],
  ['AUS', '澳大利亚', 'Australia', 'AU'],
  ['NZL', '新西兰', 'New Zealand', 'NZ'],
  ['JPN', '日本', 'Japan', 'JP'],
  ['KOR', '韩国', 'South Korea', 'KR'],
  ['CHN', '中国', 'China', 'CN'],
  ['HKG', '中国香港', 'Hong Kong', 'HK'],
  ['TWN', '中国台湾', 'Taiwan', 'TW'],
  ['SGP', '新加坡', 'Singapore', 'SG'],
  ['MYS', '马来西亚', 'Malaysia', 'MY'],
  ['THA', '泰国', 'Thailand', 'TH'],
  ['VNM', '越南', 'Vietnam', 'VN'],
  ['IDN', '印度尼西亚', 'Indonesia', 'ID'],
  ['PHL', '菲律宾', 'Philippines', 'PH'],
  ['IND', '印度', 'India', 'IN'],
  ['ARE', '阿联酋', 'United Arab Emirates', 'AE'],
  ['SAU', '沙特阿拉伯', 'Saudi Arabia', 'SA'],
  ['ISR', '以色列', 'Israel', 'IL'],
  ['EGY', '埃及', 'Egypt', 'EG'],
  ['ZAF', '南非', 'South Africa', 'ZA'],
  ['MAR', '摩洛哥', 'Morocco', 'MA'],
  ['NGA', '尼日利亚', 'Nigeria', 'NG'],
];

const byZh = new Map(), byEn = new Map(), by2 = new Map(), by3 = new Map();
for (const [c3, zh, en, c2] of ROWS) {
  byZh.set(zh, c3);
  byEn.set(en.toLowerCase(), c3);
  by2.set(c2, c3);
  by3.set(c3, c3);
}

export function resolveCountry(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  const up = s.toUpperCase();
  if (/^[A-Z]{3}$/.test(up) && by3.has(up)) return up;
  if (/^[A-Z]{2}$/.test(up) && by2.has(up)) return by2.get(up);
  // "德国" or "德国 (DE)" — take the leftmost known name in the string.
  let zhHit = '', zhAt = Infinity;
  for (const [k, v] of byZh) {
    const i = s.indexOf(k);
    if (i >= 0 && i < zhAt) { zhAt = i; zhHit = v; }
  }
  if (zhHit) return zhHit;
  const enHit = [...byEn.keys()].find((k) => s.toLowerCase().includes(k));
  if (enHit) return byEn.get(enHit);
  // Fall back to a bare code if the pool knows it but our table doesn't.
  const m = up.match(/[A-Z]{3}/);
  return m ? m[0] : '';
}

export function expandCountries(list, max = 12) {
  const codes = [];
  const unknown = [];
  const map = {};
  for (const raw of list || []) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) continue;
    const code = resolveCountry(s);
    if (!code) { unknown.push(s); continue; }
    if (!codes.includes(code)) {
      if (codes.length >= max) continue;
      codes.push(code);
    }
    if (code !== s.toUpperCase()) map[s] = code;
  }
  return { codes, unknown, map };
}

// Chinese keyword → multilingual search terms.
//
// A digital worker is a plain substring filter over the shared pool, so a
// Chinese keyword can never match an English notice or a French company name.
// Instead of guessing with a translation API, the worker expands a Chinese term
// into the trade words that actually appear in the pool — English, French,
// German, Dutch and Spanish, which is where TED notices and the French
// company register are written.

const KW_ZH = {
  饮料: ['beverage', 'beverages', 'boissons', 'getränke', 'dranken', 'bebidas'],
  饮品: ['beverage', 'boissons', 'getränke', 'dranken', 'bebidas'],
  酒: ['wine', 'vin', 'wein', 'vino', 'wijn'],
  葡萄酒: ['wine', 'vin', 'wein', 'vino', 'wijn'],
  啤酒: ['beer', 'bière', 'bier', 'birra', 'cerveza'],
  咖啡: ['coffee', 'café', 'kaffee', 'koffie', 'caffè'],
  茶叶: ['tea', 'thé', 'tee', 'tè'],
  食品: ['food', 'alimentaire', 'lebensmittel', 'voeding', 'alimentos'],
  乳制品: ['dairy', 'laitier', 'milch', 'zuivel', 'lácteo'],
  肉类: ['meat', 'viande', 'fleisch', 'vlees', 'carne'],
  水产: ['seafood', 'poisson', 'fisch', 'vis', 'pescado'],
  批发: ['wholesale', 'grossiste', 'großhandel', 'groothandel', 'mayorista'],
  进口: ['import', 'importateur', 'importeur', 'importatore', 'importador'],
  进口商: ['import', 'importateur', 'importeur', 'importatore', 'importador'],
  出口: ['export', 'exportateur', 'exporteur', 'esportatore', 'exportador'],
  分销: ['distributor', 'distributeur', 'distributie', 'distribuidor', 'distributore'],
  经销商: ['dealer', 'distributeur', 'händler', 'dealer', 'distribuidor'],
  物流: ['logistics', 'logistique', 'logistik', 'logistiek', 'logística'],
  仓储: ['warehouse', 'entrepôt', 'lager', 'magazijn', 'almacén'],
  冷链: ['cold chain', 'chaîne du froid', 'kühlkette', 'koelketen', 'cadena de frío'],
  包装: ['packaging', 'emballage', 'verpackung', 'verpakking', 'imballaggio'],
  家具: ['furniture', 'mobilier', 'möbel', 'meubels', 'mobili'],
  纺织: ['textile', 'textil', 'textiel', 'tessile', 'têxtil'],
  服装: ['apparel', 'clothing', 'vêtement', 'kleidung', 'kleding'],
  机械: ['machinery', 'machines', 'maschinen', 'machines', 'macchinari'],
  化工: ['chemical', 'chimie', 'chemie', 'chemie', 'química'],
  医疗: ['medical', 'médical', 'medizin', 'medisch', 'médico'],
  医药: ['pharmaceutical', 'pharmaceutique', 'pharma', 'farmacéutico'],
  汽车配件: ['automotive', 'automobile', 'automobil', 'autoonderdelen', 'autoricambi'],
  建材: ['construction', 'bâtiment', 'bau', 'bouw', 'construcción'],
  能源: ['energy', 'énergie', 'energie', 'energia', 'energía'],
  电子: ['electronics', 'électronique', 'elektronik', 'elektronica', 'elettronica'],
  软件: ['software', 'logiciel', 'software', 'software'],
  招聘: ['hiring', 'recrutement', 'recruiting', 'contratación'],
  采购: ['procurement', 'appel d\'offres', 'vergabe', 'aanbesteding', 'licitación'],
  招标: ['tender', 'appel d\'offres', 'vergabeverfahren', 'aanbesteding', 'licitación'],
  零售: ['retail', 'détail', 'einzelhandel', 'detailhandel', 'minorista'],
  超市: ['supermarket', 'supermarché', 'supermarkt', 'supermercato', 'supermercado'],
  餐饮: ['catering', 'restauration', 'gastronomie', 'horeca', 'restauración'],
  酒店: ['hotel', 'hôtel', 'hotel', 'hotel', 'albergo'],
  学校: ['school', 'école', 'schule', 'school', 'scuola'],
  医院: ['hospital', 'hôpital', 'krankenhaus', 'ziekenhuis', 'ospedale'],
  化妆品: ['cosmetics', 'cosmétique', 'kosmetik', 'cosmetica', 'cosmética'],
  玩具: ['toys', 'jouet', 'spielzeug', 'speelgoed', 'juguete'],
  宠物: ['pet', 'animalerie', 'tierbedarf', 'dieren', 'mascota'],
  农业: ['agriculture', 'agricole', 'landwirtschaft', 'landbouw', 'agricultura'],
  环保: ['environment', 'environnement', 'umwelt', 'milieu', 'medio ambiente'],
};

export const MAX_KEYWORDS = 12;

// Longest key first so "进口商" wins over "进口" when both would match.
const ZH_KEYS = Object.keys(KW_ZH).sort((a, b) => b.length - a.length);

export function expandKeywords(list, max = MAX_KEYWORDS) {
  const words = [];
  const unknown = [];
  const map = {};
  const seen = new Set();

  const push = (w) => {
    const s = String(w || '').trim();
    if (!s || words.length >= max) return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    words.push(s);
  };

  // Terms the user typed in Latin script go first: those are already the words
  // that appear in the pool, so they must never be crowded out by expansions.
  const zhTerms = [];
  for (const raw of list || []) {
    const term = String(raw || '').trim();
    if (!term) continue;
    if (/[\u4e00-\u9fff]/.test(term)) zhTerms.push(term);
    else push(term);
  }

  for (const term of zhTerms) {
    const hits = ZH_KEYS.filter((zh) => term.includes(zh))
      .sort((a, b) => term.indexOf(a) - term.indexOf(b));
    if (!hits.length) { unknown.push(term); continue; }
    const expanded = [];
    for (const zh of hits) {
      for (const w of KW_ZH[zh]) {
        if (!expanded.includes(w)) expanded.push(w);
      }
    }
    map[term] = expanded;
    // Leave room for other terms: at most 8 words per Chinese term.
    for (const w of expanded.slice(0, 8)) push(w);
  }

  return { words, unknown, map };
}

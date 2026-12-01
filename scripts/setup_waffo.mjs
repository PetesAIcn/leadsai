#!/usr/bin/env node
/**
 * One-shot Waffo Pancake setup for LeadsAI.
 *
 * Reads credentials from environment (never from source):
 *   WAFFO_MERCHANT_ID   MER_xxx        (required)
 *   WAFFO_PRIVATE_KEY   RSA PEM        (required)
 *   WAFFO_STORE_ID      STO_xxx        (required)
 *   WAFFO_MODE          test|prod      (default: test)
 *
 * What it does:
 *   1. Verify credentials by listing stores (GraphQL).
 *   2. Create (or reuse) 3 one-time credit products: $9/100, $29/400, $59/800.
 *   3. Register the webhook endpoint for order.completed.
 *   4. Print the exact `wrangler secret put` commands to run next.
 *
 * Usage:
 *   WAFFO_MERCHANT_ID=... WAFFO_PRIVATE_KEY=... WAFFO_STORE_ID=... \
 *     node scripts/setup_waffo.mjs
 */
import { WaffoPancake, TaxCategory } from '@waffo/pancake-ts';

const MERCHANT_ID = process.env.WAFFO_MERCHANT_ID;
const PRIVATE_KEY = process.env.WAFFO_PRIVATE_KEY;
const STORE_ID = process.env.WAFFO_STORE_ID;
const MODE = (process.env.WAFFO_MODE || 'test').toLowerCase();
const SITE = process.env.WAFFO_SITE_URL || 'https://ykd.petesai.workers.dev';
const WEBHOOK_URL = SITE.replace(/\/$/, '') + '/api/webhook/waffo';
const SUCCESS_URL = SITE.replace(/\/$/, '') + '/app/?paid=1';

function die(msg) { console.error('ERROR:', msg); process.exit(1); }
if (!MERCHANT_ID) die('WAFFO_MERCHANT_ID is required');
if (!PRIVATE_KEY) die('WAFFO_PRIVATE_KEY is required');
if (!STORE_ID) die('WAFFO_STORE_ID is required');
if (!/^STO_/.test(STORE_ID)) die('WAFFO_STORE_ID must look like STO_xxx');

const client = new WaffoPancake({ merchantId: MERCHANT_ID, privateKey: PRIVATE_KEY });

// Three credit packs. IDs are stored in CF secrets as WAFFO_PRODUCT_STARTER/GROWTH/SCALE.
const PACKS = [
  { key: 'STARTER', name: 'Starter · 100 credits',   amount: '9.00',  credits: 100 },
  { key: 'GROWTH',  name: 'Growth · 400 credits',    amount: '29.00', credits: 400 },
  { key: 'SCALE',   name: 'Scale · 800 credits',     amount: '59.00', credits: 800 },
];

async function main() {
  console.log('==> Verifying credentials (list stores)');
  const storesRes = await client.graphql.query({
    query: `query { stores { id name status } }`,
  });
  const stores = storesRes.data?.stores ?? [];
  console.log('    stores:', stores.map(s => `${s.id}(${s.name})`).join(', ') || '(none visible)');
  const match = stores.find(s => s.id === STORE_ID);
  if (!match) {
    console.warn('    WARNING: STORE_ID not in the visible store list. Will still attempt product creation.');
  } else {
    console.log('    target store matched:', match.name, match.status);
  }

  console.log('==> Creating / verifying one-time products (mode=' + MODE + ')');
  const productIds = {};
  for (const p of PACKS) {
    const { product } = await client.onetimeProducts.create({
      storeId: STORE_ID,
      name: p.name,
      description: `${p.credits} LeadsAI credits — one-time purchase, no subscription.`,
      prices: { USD: { amount: p.amount, taxCategory: TaxCategory.SaaS } },
      successUrl: SUCCESS_URL,
      metadata: { app: 'leadscope', plan: p.key.toLowerCase(), credits: String(p.credits) },
    });
    productIds[p.key] = product.id;
    console.log(`    ${p.key}: ${product.id}  ($${p.amount} / ${p.credits} credits)`);
    // Products are created in test by default; publish for prod.
    if (MODE === 'prod') {
      try { await client.onetimeProducts.publish({ id: product.id }); console.log('       published to prod'); }
      catch (e) { console.warn('       publish failed:', String(e?.message || e).slice(0, 120)); }
    }
  }

  console.log('==> Registering webhook');
  try {
    const wh = await client.webhooks.add({
      storeId: STORE_ID,
      channel: 'http',
      url: WEBHOOK_URL,
      events: ['order.completed'],
      testMode: MODE !== 'prod',
    });
    console.log('    webhook registered:', wh?.webhook?.id || wh?.id || '(ok)');
  } catch (e) {
    console.warn('    webhook add failed (may already exist):', String(e?.message || e).slice(0, 160));
  }

  console.log('\n==> Done. Now set Cloudflare secrets (copy/paste):');
  console.log(`printf '%s' '${MERCHANT_ID}' | npx wrangler secret put WAFFO_MERCHANT_ID`);
  console.log(`printf '%s' '<RSA PRIVATE KEY>' | npx wrangler secret put WAFFO_PRIVATE_KEY`);
  console.log(`printf '%s' '<WEBHOOK PUBLIC KEY>' | npx wrangler secret put WAFFO_WEBHOOK_PUBLIC_KEY`);
  console.log(`printf '%s' '${STORE_ID}' | npx wrangler secret put WAFFO_STORE_ID`);
  console.log(`printf '%s' '${MODE}' | npx wrangler secret put WAFFO_MODE`);
  console.log(`printf '%s' '${productIds.STARTER}' | npx wrangler secret put WAFFO_PRODUCT_STARTER`);
  console.log(`printf '%s' '${productIds.GROWTH}' | npx wrangler secret put WAFFO_PRODUCT_GROWTH`);
  console.log(`printf '%s' '${productIds.SCALE}' | npx wrangler secret put WAFFO_PRODUCT_SCALE`);
  console.log('\nProduct IDs:', JSON.stringify(productIds));
}

main().catch(e => {
  console.error('SETUP FAILED:', String(e?.message || e));
  if (e?.errors) console.error(JSON.stringify(e.errors, null, 2));
  process.exit(1);
});

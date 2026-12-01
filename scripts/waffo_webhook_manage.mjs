#!/usr/bin/env node
/**
 * Manage Waffo Pancake webhooks for LeadsAI using live merchant credentials.
 *
 * Env (never hardcoded):
 *   WAFFO_MERCHANT_ID   MER_xxx
 *   WAFFO_PRIVATE_KEY   RSA private key (raw PKCS#8 base64 OR PEM)
 *   WAFFO_STORE_ID      STO_xxx
 *
 * Usage:
 *   node scripts/waffo_webhook_manage.mjs list
 *   node scripts/waffo_webhook_manage.mjs add     [--url ...] [--mode test|prod]
 *   node scripts/waffo_webhook_manage.mjs remove  <webhook-uuid>
 *   node scripts/waffo_webhook_manage.mjs update  <webhook-uuid> --url ...
 */
import { WaffoPancake } from '@waffo/pancake-ts';

const MERCHANT_ID = process.env.WAFFO_MERCHANT_ID;
const STORE_ID = process.env.WAFFO_STORE_ID;
let PRIVATE_KEY = process.env.WAFFO_PRIVATE_KEY || '';
const NEW_URL = 'https://leadsai.cc/api/webhook/waffo';
const EVENTS = ['order.completed', 'refund.succeeded', 'refund.failed'];

function die(msg) { console.error('ERROR:', msg); process.exit(1); }
if (!MERCHANT_ID) die('WAFFO_MERCHANT_ID is required');
if (!STORE_ID) die('WAFFO_STORE_ID is required');
if (!PRIVATE_KEY) die('WAFFO_PRIVATE_KEY is required');

// Normalize key to PEM (SDK expects PEM). Accept raw PKCS#8 base64 too.
if (!PRIVATE_KEY.includes('BEGIN')) {
  const b64 = PRIVATE_KEY.replace(/\s+/g, '');
  const body = (b64.match(/.{1,64}/g) || []).join('\n');
  PRIVATE_KEY = '-----BEGIN PRIVATE KEY-----\n' + body + '\n-----END PRIVATE KEY-----\n';
}

const client = new WaffoPancake({ merchantId: MERCHANT_ID, privateKey: PRIVATE_KEY });

async function verify() {
  const res = await client.graphql.query({ query: `query { stores { id name status } }` });
  const stores = res.data?.stores ?? [];
  console.log('credential OK. stores:', stores.map(s => `${s.id}(${s.name}/${s.status})`).join(', ') || '(none)');
  return stores;
}

async function list() {
  // Store.storeWebhooks — GraphQL field on Store
  const LOOKUP_ID = process.env.WAFFO_STORE_UUID || STORE_ID;
  const res = await client.graphql.query({
    query: `query($id: String!) { store(id: $id) { id name storeWebhooks { id url channel events testMode createdAt } } }`,
    variables: { id: LOOKUP_ID },
  });
  if (res.errors?.length) { console.error('graphql errors:', JSON.stringify(res.errors)); }
  const store = res.data?.store;
  if (!store) { console.log('no store returned; raw:', JSON.stringify(res.data).slice(0, 400)); return []; }
  const whs = store.storeWebhooks ?? [];
  console.log(`store ${store.id} (${store.name}) — ${whs.length} webhook(s):`);
  for (const w of whs) {
    console.log(`  - ${w.id}`);
    console.log(`    url:      ${w.url}`);
    console.log(`    channel:  ${w.channel}   mode: ${w.testMode ? 'TEST' : 'PROD'}`);
    console.log(`    events:   ${(w.events || []).join(', ')}`);
  }
  return whs;
}

async function add(mode) {
  const testMode = mode !== 'prod';
  console.log(`adding webhook: ${NEW_URL} (mode=${testMode ? 'TEST' : 'PROD'}, events=${EVENTS.join(',')})`);
  const res = await client.webhooks.add({
    storeId: STORE_ID,
    channel: 'http',
    url: NEW_URL,
    events: EVENTS,
    testMode,
  });
  console.log('added:', JSON.stringify(res).slice(0, 500));
}

async function remove(id) {
  console.log('removing webhook:', id);
  const res = await client.webhooks.remove({ id });
  console.log('removed:', JSON.stringify(res).slice(0, 300));
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  await verify();
  if (cmd === 'list') { await list(); return; }
  if (cmd === 'add') {
    const mIdx = args.indexOf('--mode');
    await add(mIdx >= 0 ? args[mIdx + 1] : 'test');
    await list();
    return;
  }
  if (cmd === 'remove') { if (!args[0]) die('remove needs a webhook uuid'); await remove(args[0]); await list(); return; }
  if (cmd === 'update') { die('use remove+add for host change (channel/testMode immutable)'); }
  die('unknown command: ' + cmd);
}

main().catch(e => {
  console.error('FAILED:', String(e?.message || e));
  if (e?.errors) console.error(JSON.stringify(e.errors, null, 2));
  process.exit(1);
});

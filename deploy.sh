#!/usr/bin/env bash
# One-shot deploy to Cloudflare free tier.
# Usage:
#   export CLOUDFLARE_API_TOKEN="..."
#   export CF_ACCOUNT_ID="..."
#   bash deploy.sh
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN first}"
: "${CF_ACCOUNT_ID:?Set CF_ACCOUNT_ID first}"

cd "$(dirname "$0")"

echo "==> Checking Cloudflare identity"
npx wrangler whoami

echo "==> Creating D1 database (safe to re-run)"
OUT=$(npx wrangler d1 create ykd-global-db 2>&1 || true)
printf '%s\n' "$OUT"
ID=$(printf '%s\n' "$OUT" | sed -n 's/.*database_id = "\([^"]*\)".*/\1/p' | head -n 1)
if [ -n "$ID" ]; then
  sed -i "s/REPLACE_WITH_D1_DATABASE_ID/$ID/" wrangler.toml
  echo "==> Wrote database_id into wrangler.toml"
fi

if grep -q "REPLACE_WITH_D1_DATABASE_ID" wrangler.toml; then
  echo "ERROR: database_id is still a placeholder. Create the D1 database in the dashboard and paste its ID into wrangler.toml." >&2
  exit 1
fi

echo "==> Applying schema to remote D1"
npx wrangler d1 execute ykd-global-db --remote --file=./schema.sql

# Real payments via Waffo Pancake. Secrets are set via `wrangler secret put`,
# never written into code or wrangler.toml. Pass them as env vars to this script.
if [ -n "${WAFFO_MERCHANT_ID:-}" ]; then
  echo "==> Configuring Waffo payment secrets"
  printf '%s' "${WAFFO_MERCHANT_ID}" | npx wrangler secret put WAFFO_MERCHANT_ID
  printf '%s' "${WAFFO_PRIVATE_KEY}" | npx wrangler secret put WAFFO_PRIVATE_KEY
  printf '%s' "${WAFFO_WEBHOOK_PUBLIC_KEY}" | npx wrangler secret put WAFFO_WEBHOOK_PUBLIC_KEY
  [ -n "${WAFFO_STORE_ID:-}" ] && printf '%s' "${WAFFO_STORE_ID}" | npx wrangler secret put WAFFO_STORE_ID
  [ -n "${WAFFO_MODE:-}" ] && printf '%s' "${WAFFO_MODE}" | npx wrangler secret put WAFFO_MODE
  # Product IDs map to the three credit packs in the UI.
  [ -n "${WAFFO_PRODUCT_STARTER:-}" ] && printf '%s' "${WAFFO_PRODUCT_STARTER}" | npx wrangler secret put WAFFO_PRODUCT_STARTER
  [ -n "${WAFFO_PRODUCT_GROWTH:-}" ] && printf '%s' "${WAFFO_PRODUCT_GROWTH}" | npx wrangler secret put WAFFO_PRODUCT_GROWTH
  [ -n "${WAFFO_PRODUCT_SCALE:-}" ] && printf '%s' "${WAFFO_PRODUCT_SCALE}" | npx wrangler secret put WAFFO_PRODUCT_SCALE
else
  echo "==> Skipping Waffo secrets (no WAFFO_MERCHANT_ID). Payments disabled until configured."
fi

echo "==> Deploying Worker + static assets"
npx wrangler deploy

echo "==> Done. Open the *.workers.dev URL printed above."
echo "==> Next: in Waffo dashboard set Webhook URL to https://<your-worker>/api/webhook/waffo (event: order.completed)."

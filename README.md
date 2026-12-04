# LeadsAI

> **Global B2B Leads, Artificial Intelligence.**
>
> 🌐 **Try the live product → [leadsai.cc](https://leadsai.cc)**

![LeadsAI](public/og-image.png)

LeadsAI turns free, publicly available data into qualified B2B leads — with verified contacts, buying signals, and hiring intent. No subscriptions, no purchased contact databases. Start with **10 welcome credits**.

---

## Why LeadsAI

Finding overseas buyers is slow and expensive. LeadsAI scans public sources every day and surfaces the signals that actually matter:

- 🏛️ **Public procurement notices** — EU (TED) tenders, refreshed 4× daily, with buyer details
- 🏢 **Hiring signals** — companies hiring for sales / BD / partnerships (Greenhouse, Ashby, RemoteOK)
- 🔓 **Verified contacts** — emails, phone numbers and websites published in the original public record
- 🧠 **Digital Workers** — filter the lead pool by your keywords, countries and intent
- 🔒 **7-day exclusivity** — once you unlock a lead, it's yours alone for 7 days

Everything is built on the **Cloudflare free tier** — Workers, D1, Cron Triggers, Turnstile and Web Analytics.

---

## Live product

| | |
|---|---|
| **Website** | [leadsai.cc](https://leadsai.cc) |
| **App** | [leadsai.cc/app](https://leadsai.cc/app/) |
| **Pricing** | [leadsai.cc/#pricing](https://leadsai.cc/#pricing) |
| **Data sources** | [leadsai.cc/#sources](https://leadsai.cc/#sources) |
| **Contact** | ai@leadsai.cc |

> The repo is the **source code**. The hosted, ready-to-use product is at **[leadsai.cc](https://leadsai.cc)**.

---

## Features

- **Email + password auth** with 6-digit email verification (Resend), PBKDF2 hashing and HMAC-signed sessions
- **Cloudflare Turnstile** bot protection on auth endpoints
- **Shared lead pool** with per-user credits, unlocks and 7-day exclusivity
- **First 10 contact unlocks free**, then 1 credit each — enforced server-side
- **Credit packs** via real Waffo Pancake checkout (`order.completed` webhook → credits, idempotent by event id)
- **Daily crawling** across 4 public sources, on a free-tier budget
- **SEO / GEO ready**: `robots.txt`, `sitemap.xml`, `llms.txt`, `security.txt`, JSON-LD, OG/Twitter metadata
- **Security headers**, canonical redirects, HTTPS/www enforcement at the Worker layer
- **Responsive UI** down to 320px, with a click-through lead detail drawer

---

## Tech stack

| Layer | Choice |
|---|---|
| Runtime | Cloudflare Workers (ES modules) |
| Database | Cloudflare D1 (SQLite) |
| Scheduling | Cron Triggers (4 jobs/day across sources) |
| Static assets | Workers Static Assets (`run_worker_first = true`) |
| Email | Resend |
| Payments | Waffo Pancake |
| Bot protection | Cloudflare Turnstile |
| Analytics | Cloudflare Web Analytics |

---

## Repository layout

```
src/
  index.js            # Worker router (API + assets + cron)
  waffo.js            # Waffo checkout + webhook signature verification
  auth.js             # password hashing + session tokens
  email.js            # Resend verification emails
  db*.js              # D1 data access (leads, users, unlocks, credits)
  sources/            # pluggable lead crawlers (ted, findtender, greenhouse, remoteok, ashby)
public/
  index.html          # marketing site
  app/index.html      # logged-in workspace
  ads.js              # low-intrusion responsive ads
schema.sql            # D1 schema
scripts/              # Waffo setup / webhook helpers (no credentials embedded)
wrangler.toml         # Cloudflare config
```

---

## Run locally

```bash
npm install
npx wrangler dev
```

Secrets are supplied via `wrangler secret put` / `.dev.vars` — never committed. See `deploy.sh` for the full Cloudflare setup sequence.

---

## Deploy

`main` is the source of truth. Every push is built and shipped by **Cloudflare Workers Builds** — there is no manual deploy step:

```bash
git push origin main   # → Workers Builds → production
```

Each build first runs `scripts/check-imports.mjs` (wired via `[build]` in `wrangler.toml`), so a syntax error or an import pointing at a file that was never committed fails the build instead of silently leaving production on the previous version. `npm run deploy` still works for a manual deploy, but production should stay driven from `main` so the live version always maps to a commit.

---

## License

[MIT](LICENSE) · © 2026 PetesAIcn

---

### Built with the Cloudflare free tier. Try it → [leadsai.cc](https://leadsai.cc)

# Utilmo AI — Assistant immobilier (realtor lead assistant)

Multi-tenant subscription product: every realtor gets **their own branded assistant** on their website. It qualifies visitors (buy, sell, invest, valuation, visit, rental), asks explicit permission to be contacted, and delivers the lead to **Utilmo CRM**, which runs the e-mail/SMS automations.

> Separate application. It does not modify, share a database with, or deploy over the production customer-support assistant.

## What is in this branch

| Part | Where |
|---|---|
| Repository audit, architecture (ADR), implementation plan | `docs/01–03` |
| Operations (run, deploy, roll back), known limitations, CRM checklist, acceptance matrix | `docs/04–07` |
| Deterministic qualification engine (authoritative), FR/EN parsers, FAQ matching, safety rules | `src/core/` |
| Optional, interchangeable model (`none` / Anthropic / OpenAI-compatible), validated and guarded | `src/providers/`, `src/core/model-output.ts` |
| Postgres schema with row-level security per tenant | `netlify/database/migrations/` (applied by Netlify Database on deploy) |
| Public chat API, dashboard API, platform API, billing webhook, CRM outbox worker | `src/server/` |
| CRM adapters: mock (working) and Utilmo (stub until API docs) | `src/crm/` |
| Embeddable widget: 3 kB loader + iframe app, themed per realtor; tap-to-answer choices, budget slider, address picker verified against Adresses Québec | `apps/widget/`, `src/server/address.ts` |
| Realtor dashboard + Utilmo platform console (production admin design) | `apps/dashboard/` |
| Netlify functions (API every request, worker every minute) | `netlify/` |

## Quick start

```bash
npm install
npm run build
npm run dev
```

- Sales demo (Utilmo branding): http://localhost:8888/
- Fake realtor website (realtor branding, cross-origin embed): http://localhost:3000/
- Dashboard: http://localhost:8888/app/ — dev logins are printed in the terminal.

```bash
npm test
npm run typecheck
```

## Install on a realtor website

```html
<script src="https://<deployment>/widget.js" data-assistant="ra_xxxxxxxx" async></script>
```

The assistant only loads on domains the realtor verified by DNS TXT record. Branding (colours, logo, avatar, welcome, launcher text, offered projects) is edited in *Apparence* with a live preview.

## Key decisions

- **Rules first, AI optional.** The state engine decides what to ask and what is stored; a model may only rephrase and propose fields, which are re-validated against the visitor's own words.
- **Consent is explicit and purpose-separated** (contact vs marketing), versioned, never inferred.
- **No lost leads, no duplicates.** Lead + outbox row in one transaction; ordered, idempotent, retried delivery.
- **Tenant isolation in the database**, not only in code (Postgres RLS, forced).
- **No new external services.** Netlify + Postgres only. No Utilmo endpoint has been invented: see `docs/06_CRM_INTEGRATION.md`.

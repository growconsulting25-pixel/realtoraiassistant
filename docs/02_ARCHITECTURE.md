# 2. Architecture decision record (ADR-001)

Status: proposed for review · 2026-12-07

## Decision

Build the realtor assistant as a **separate application** (this repository, its own Netlify site, its own Postgres database) on the **same stack as the production assistant**: Netlify Functions + Postgres + React/Tailwind dashboard + Preact widget. The production customer-support assistant is not modified, not imported, and shares no database or credentials.

Why: zero risk to production, no new vendors (cost stays at Netlify + Postgres + optional model API), the team already operates this stack, and the audit found good reusable building blocks (see `01_REPOSITORY_AUDIT.md`).

## Shape of the product

```
Realtor website                                   Realtor-assistant deployment (one for all brokers)
┌──────────────────────────────┐                  ┌─────────────────────────────────────────────────────┐
│ <script src=…/widget.js       │  loads           │ /widget.js            loader (vanilla, ~3 KB)      │
│   data-assistant-id=PUBLIC_ID>│ ───────────────▶ │ /w/:publicId          iframe page; CSP frame-       │
│  └ iframe (our origin) ◀──────┼── postMessage ── │                       ancestors = verified domains  │
└──────────────────────────────┘  (origin-checked) │ /api/widget/:id/bootstrap   public branding only     │
                                                   │ /api/widget/:id/session     short-lived scoped token │
                                                   │ /api/chat/:sid/messages     state engine turn        │
                                                   │ /api/chat/:sid/consent      explicit permission      │
                                                   │ /api/dashboard/*            realtor dashboard (RBAC) │
                                                   │ /api/admin/*                super-admin              │
                                                   │ /api/billing/webhook        signature + replay check │
                                                   │ outbox worker (scheduled, every minute)             │
                                                   ├─────────────────────────────────────────────────────┤
                                                   │ Postgres — tenant_id on every row, RLS + FORCE RLS   │
                                                   ├─────────────────────────────────────────────────────┤
                                                   │ CRM adapter: Mock (now) │ Utilmo (when API is known) │
                                                   │ Model adapter: none │ anthropic │ openai-compatible   │
                                                   └─────────────────────────────────────────────────────┘
```

Turn flow (spec §2): loader → bootstrap → session token → message API → **deterministic state engine** (+ optional model) → lead + outbox row in **one transaction** → CRM worker → Utilmo workflows (e-mail/SMS stay in Utilmo) → broker.

## Branding: one product, many brands

- Every realtor (tenant) has their own assistant with **their own branding**: assistant name, logo/avatar, primary/accent colours, launcher label and position, FR/EN welcome text, privacy link, broker profile. Stored in `assistants.theme_json` + `broker_profiles`, served by the public bootstrap, applied as CSS variables in the iframe. No rebuild per realtor.
- The dashboard keeps the Utilmo design (replicated from the production admin) and shows the realtor's own logo/name in its header and in a live preview of their widget.
- A **Utilmo-branded demo tenant** (`demo-utilmo`) is seeded for the sales team: same code, Utilmo colours and logo, mock CRM, test conversations excluded from metrics and billing. Sales can re-brand it for a prospect in Appearance and show the live preview.

## Key decisions

| # | Decision | Rationale |
|---|---|---|
| 1 | Separate app, same stack | Production untouched; no new services |
| 2 | Postgres RLS via `SET LOCAL ROLE app_tenant` + `app.tenant_id` inside a transaction | Isolation enforced by the database, not only by queries. Cross-tenant lookups (public ID → assistant, worker job claiming, login, super-admin) happen in a small, named "service" context |
| 3 | **Deterministic state engine is authoritative**; the model is optional | Works with no model at all (`AI_PROVIDER=none`). The model may only propose `reply`, `intents`, `extracted_fields` (with verbatim evidence), `faq_ids`, `handover_reason`; the server validates everything and alone decides state, consent, lead status and delivery |
| 4 | Model adapters use plain `fetch` (no SDKs): `anthropic`, `openai-compatible` (OpenAI, Mistral, Groq, Ollama, Gemini's compatible endpoint…), `none` | Interchangeable via env; benchmark before choosing (spec §2). Bounded timeout + tokens per turn |
| 5 | iframe widget, CSP `frame-ancestors` from verified domains, origin-checked `postMessage` | Host page can't read the conversation or token; the browser enforces the domain allowlist |
| 6 | Durable outbox + scheduled worker in Postgres (no external queue) | Low cost; leases, exponential backoff with jitter, capped attempts, dead-letter, reconciliation after timeouts, ordered revisions |
| 7 | CRM adapter contract with a **mock** implementation; the Utilmo adapter is a stub until documentation exists | Spec §7: no invented endpoints |
| 8 | Separate consent records per purpose (`inquiry`, `marketing`) with notice version | Law 25 / CASL separation; never inferred |
| 9 | Knowledge = paired FR/EN articles with review status and expiry; global (read-only for brokers) + tenant custom | Expired/unreviewed regulated content is suppressed and replaced by a safe referral |
| 10 | Entitlements server-side, configurable allowance; billing provider pluggable (Utilmo billing preferred, Stripe-signature verifier as fallback) | No hardcoded pricing |
| 11 | Own e-mail/password auth (memberships per tenant, super-admin flag) | Utilmo SSO unverified |

## Environments

`dev` (PGlite, mock CRM, `AI_PROVIDER=none`), `staging` (own Netlify site + DB, mock or sandbox CRM), `prod` (explicit authorization required). No production credentials are ever used in tests. `.env.example` contains placeholders only.

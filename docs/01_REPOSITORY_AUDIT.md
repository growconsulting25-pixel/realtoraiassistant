# 1. Repository audit

Date: 2026-12-07 · Audited: `growconsulting25-pixel/Utilmo-Ai-Assistant` @ `db1b075` (read-only clone; **nothing in it was modified**).
Target: `growconsulting25-pixel/realtoraiassistant` (empty at start) — the realtor assistant is built here as a **separate application**.

## 1.1 What the production assistant is

A single-company sales & support assistant for Utilmo itself (~8.5 k lines of TypeScript).

| Area | Implementation | Files |
|---|---|---|
| Hosting | Netlify (static + Functions, scheduled function every 10 min); also a standalone Node server + Dockerfile | `netlify.toml`, `netlify/functions/*`, `server/standalone.ts` |
| Database | Netlify Database (Postgres) via `@netlify/database`, `DATABASE_URL` override; SQL migrations applied on deploy; PGlite (embedded Postgres) for tests/dev | `server/db.ts`, `server/pglite.ts`, `server/migrate.ts`, `netlify/database/migrations/` |
| Auth | Own e-mail/password auth (scrypt), HMAC-signed HttpOnly cookie, CSRF header, roles owner/admin/editor/viewer, lockout, audit log | `server/admin-auth.ts` |
| Secrets | AES-256-GCM encryption of integration secrets at rest; missing app secrets auto-generated into an `app_secrets` table | `server/crypto.ts`, `server/env.ts` |
| Public API security | Signed visitor session tokens, origin allowlist, DB-backed fixed-window rate limits, per-conversation locks, idempotent `clientMessageId` | `server/session.ts`, `server/origin.ts`, `server/ratelimit.ts`, `server/public-api.ts` |
| AI | Provider interface (`json` + `stream`) with Anthropic and OpenAI adapters (SDKs), scripted test double refused in production; two-model pipeline (analysis + streamed reply) | `packages/ai-core/src/providers/*`, `server/ai.ts` |
| Deterministic logic | E-mail/phone (libphonenumber, CA default), name patterns, FR/EN detection, injection heuristics, secret redaction, state policy | `packages/ai-core/src/extraction.ts`, `injection.ts`, `policy.ts` |
| CRM | **No Utilmo CRM API.** Generic signed webhooks with retries (`webhook_deliveries`). The admin UI itself states that no documented Utilmo API endpoint was provided. | `server/webhooks.ts`, `apps/admin/src/i18n.ts` |
| Knowledge | Website crawl + documents, Postgres full-text search, optional pgvector | `server/knowledge.ts`, `server/retrieval.ts` |
| Widget | Preact + Shadow DOM (~18 KB gz), NDJSON streaming, inline + floating, FR/EN | `packages/widget/` |
| Dashboard | React 19 + Tailwind 3, Montserrat/Poppins, brand `#4c2b7b` / accent `#f47421`, sidebar nav, hash routing, FR source strings with EN map | `apps/admin/` |
| Tests | Vitest unit + integration on PGlite with a fake LLM; e2e script; eval runner | `tests/` |

## 1.2 Reusable — and how it is reused

The realtor app **copies and adapts** these modules (not imported across repos, so production can never be affected by a change here):

| Reused | Adaptation for the realtor product |
|---|---|
| Netlify Functions + Postgres + PGlite test harness + migration runner | Same stack; new database, new migrations folder `db/migrations` |
| `Db` interface, rate-limit SQL, TTL lock | Extended with `withTenant()` transactions that `SET LOCAL ROLE app_tenant` and set `app.tenant_id` so **Postgres RLS** enforces isolation |
| crypto (AES-256-GCM, scrypt, HMAC, safeEqual, IP hash) | Unchanged in substance |
| Signed session token, origin/host matching | Session token now short-lived and scoped to tenant + assistant + conversation |
| Admin auth (cookie, CSRF header, lockout, roles, audit) | Users can belong to several tenants (`memberships`); platform super-admin flag |
| Provider interface + test double pattern | Rewritten as dependency-free `fetch` adapters with **typed JSON output only** (no streaming); `none` provider = deterministic-only |
| libphonenumber extraction, language detection, injection heuristics | Extended with Québec real-estate parsers (budget, timeline, property type, areas) |
| Dashboard design system (`index.css` components, `ui.tsx`, sidebar layout, `Stat`/`Bars`, badges, i18n approach) | Replicated 1:1 visually; pages re-scoped for realtors |
| Widget look & feel (CSS variables, header, bubbles, language switch) | Re-hosted inside an **iframe** (spec §8) with a tiny loader script |

## 1.3 Gaps between production and this specification

| Spec requirement | Production today | Consequence |
|---|---|---|
| RLS with membership checks (§5) | App-level `organization_id` filters only | New schema with RLS + FORCE RLS on every tenant table |
| Subscription product, entitlements, quotas (§1, §12) | None (single company) | New `subscriptions`, `usage_events`, quota checks |
| Separate inquiry vs marketing consent with notice version (§11) | A single consent JSON on the lead | New `consents` table, explicit consent endpoint |
| CRM adapter + durable outbox, reconciliation, ordering (§7) | Fire-and-retry webhooks | New adapter contract, outbox with leases, backoff + jitter, dead-letter, manual review |
| Typed model JSON, server owns all state (§4) | Model analysis JSON + free-form streamed reply | Single JSON call validated against an allowlist; deterministic fallback |
| Realtor intents/fields (buyer/seller/investor/valuation/visit) | SaaS sales funnel states | New state engine |
| Reviewed, paired FR/EN FAQ with expiry suppression (§10) | Crawled website chunks | New `knowledge_articles` with review workflow |
| iframe isolation, frame-ancestors (§8) | Shadow DOM in host page | New loader + iframe app |

## 1.4 Blockers / items requiring the business

1. **Utilmo CRM API documentation and sandbox credentials** — not available. A mock adapter is used; `UtilmoCrmAdapter` is a stub that refuses every call (`not_implemented`). No endpoint is invented.
2. **Utilmo SSO** — unverified; separate e-mail/password auth is used initially (spec §9).
3. **Utilmo billing** — unverified; entitlements are provider-agnostic. A Stripe-signature verifier is included as the documented fallback; no Stripe account is created or called.
4. **Legal/privacy review** (Law 25, CASL), FAQ review, model benchmark, pricing — business decisions, see `docs/05_KNOWN_LIMITATIONS.md`.
5. **Database role creation**: RLS relies on a `NOLOGIN` role `app_tenant` granted to the app's database user. This works on PGlite and standard Postgres; it must be confirmed on the chosen managed Postgres (Netlify Database/Neon allow role creation by the database owner — to verify in staging).

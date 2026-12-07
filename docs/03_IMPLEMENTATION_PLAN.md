# 3. Implementation plan (file level)

Each milestone ends with `npm test` + `npm run typecheck` green, and a commit on branch `claude/sleepy-bell-nmx268`.

| M | Scope (spec §13) | Files | Acceptance tests |
|---|---|---|---|
| 1 | Audit, ADR, plan | `docs/01–03`, `spec/` (handoff kit) | — |
| 2 | Tenant schema, RLS, auth, fixtures | `db/migrations/0001_schema.sql`, `0002_rls.sql`, `src/server/db.ts`, `pglite.ts`, `migrate.ts`, `auth.ts`, `seed.ts` | S01 |
| 3 | State engine, bilingual FAQ, model adapter, deterministic fallback | `src/core/{fields,parsers,intents,safety,engine,replies,faq,model-output,prompt}.ts`, `src/providers/*`, `src/server/chat.ts` | C01–C16, U05, U08, S03, S04 |
| 4 | Widget + accessibility, local test site | `apps/widget/loader.ts`, `apps/widget/frame/*`, `src/server/frame.ts`, `apps/test-site/` | U01, U03, U06 |
| 5 | Durable outbox, mock CRM, mapping | `src/crm/{types,mock,utilmo,mapping}.ts`, `src/server/{leads,outbox}.ts` | C08–C10, R01–R08, S05, S07 |
| 6 | Realtor dashboard, onboarding, super-admin, knowledge publishing | `src/server/dashboard-api.ts`, `admin-api.ts`, `apps/dashboard/*` | U02, U04, U07, S06 |
| 7 | Entitlements, billing webhook, metrics | `src/server/{billing,metrics}.ts` | S07, S08, U02 |
| 8 | Security/privacy review, pilot, deploy/rollback playbook | `docs/04_OPERATIONS.md`, `docs/05_KNOWN_LIMITATIONS.md` | Release gate |

Milestone 8 items that need people (legal review, real CRM sandbox, pilot brokers, production deploy) are prepared but **not executed**: no deployment, purchase or external account is made.

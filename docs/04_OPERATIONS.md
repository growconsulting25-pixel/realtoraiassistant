# 4. Operations — run, deploy, roll back

This app is a **separate Netlify site** with its own database. It shares no code path, environment, database or domain with the production support assistant. Nothing in this repository deploys anything on its own.

## Local development

```bash
npm install
npm run build            # dashboard (/app/), widget (/widget.js + /widget/frame.*), brand assets
npm run dev              # PGlite in .data/, mock CRM, seeds demo data
```

- `http://localhost:8888/` — Utilmo-branded sales demo (`demo-utilmo` tenant, mock CRM).
- `http://localhost:3000/` — fictitious realtor website embedding a realtor-branded assistant cross-origin.
- `http://localhost:8888/app/` — dashboard. Dev logins are printed at startup (`marie@example.test` = realtor owner, `admin@example.test` = Utilmo super-admin). Dev only.
- `MEMORY_DB=1 npm run dev` uses a throwaway in-memory database.

Tests: `npm test` (PGlite, no network, no external service). Typecheck: `npm run typecheck`.

## Environments

| | Dev | Staging | Production |
|---|---|---|---|
| Database | PGlite (`.data/`) | Netlify DB / Postgres 15+ | Netlify DB / Postgres 15+ (separate) |
| CRM | mock | mock, then Utilmo **sandbox** | Utilmo production credentials (per realtor, entered in the dashboard) |
| Model | `AI_PROVIDER=none` | optional | optional (`none` is a fully working mode) |
| Secrets | dev placeholders allowed | real, unique | real, unique, never reused |

Required variables are listed in `.env.example`. `SESSION_SECRET`, `AUTH_SECRET`, `ENCRYPTION_KEY`, `SETUP_TOKEN` must each be ≥ 32 random characters outside dev; the app refuses to start a request without them.

## First deployment (staging, then production)

1. Create a **new** Netlify site from this branch (do not attach it to the production assistant's site). Build command and publish directory come from `netlify.toml`.
2. Provision Postgres (Netlify DB or any Postgres 15+) and set `DATABASE_URL`.
3. Run migrations once from a trusted machine or CI: `DATABASE_URL=… npm run migrate` (idempotent, advisory-locked).
   - Migration `0002_rls.sql` creates role `app_tenant` and grants it to the migrating user. The **application must connect as the same user** (or one granted `app_tenant`). That user must not have `BYPASSRLS`. Verify once: `SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user;` → `false`.
4. Set secrets and `APP_BASE_URL`. Keep `REQUIRE_DOMAIN_VERIFICATION=true` and `ALLOW_LOCALHOST_ORIGINS=false`.
5. Open `/app/`, create the first super-admin with `SETUP_TOKEN` (works once), then rotate or remove `SETUP_TOKEN`.
6. Import the global knowledge base: it is imported **pending review**, never auto-published. Publish each article from *Plateforme → Révision des réponses* after a qualified review.
7. **Managed service**: Utilmo staff create and fully set up each realtor from *Plateforme → Courtiers → Nouveau courtier* (account + profile), then *Gérer* opens that realtor's whole dashboard (appearance, answers, Utilmo CRM webhook, installation snippet, leads). Every staff change is written to the realtor's audit log. Giving the realtor their own login is optional (invitation link).
   Previously: (name + owner e-mail). Copy the **invitation link** and send it: the realtor chooses their own password and lands in their own dashboard. They complete the checklist (profile, branding, CRM, installation — the domain is verified automatically once the snippet is on their site — test, activation) and invite their team from *Équipe*.
   - Forgotten password: *Plateforme → Réinitialiser un mot de passe* gives a 24 h link.

Scheduled functions: `netlify/functions/worker.ts` runs every minute (CRM outbox) and hourly at minute 0 (retention purge, housekeeping). Manual run: `DATABASE_URL=… npm run worker -- --retention`.

## Rollback

- **Code**: redeploy the previous successful deploy in Netlify (instant). Migrations are additive; there is no destructive migration in this release.
- **One realtor**: *Installation → Mettre en pause* (new sessions show the broker's contact details instead; queued CRM deliveries still complete), or super-admin sets the tenant to `suspended`.
- **Whole product**: remove the `<script>` from realtor sites or pause assistants; the CRM keeps every lead already delivered.
- **CRM incident**: deliveries retry with backoff up to 8 attempts, then dead-letter. After the fix, *Leads → Réessayer l'envoi* (or `requeue`) replays them in revision order without duplicates.

## Monitoring

- *Plateforme → Erreurs CRM*: failed / dead / manual-review deliveries per realtor (no personal data).
- `audit_logs`: exports, erasures, support access, configuration changes, `alert.integration_error`, `crm.dead_letter`.
- Server logs are structured and redacted (emails, phones, secret-looking strings masked).

## Data protection routines

- Access/erasure request: *Leads → Supprimer* deletes the conversation, messages, lead, consents and outbox rows (audited). Delete the contact in Utilmo CRM separately.
- Retention: per realtor (*Compte et forfait*), default 365 days, purged automatically.
- Support access: super-admins have **no** tenant data access by default; they open a justified, time-limited grant (5–120 min) that is logged in the realtor's audit log.

# Master development specification

## 1. Product and business goals
Utilmo AI — Assistant immobilier is a multi-tenant subscription add-on for Québec real estate brokers. Turn anonymous website visitors into contactable buyer, seller and investor leads; answer routine questions; route requests to the correct broker in Utilmo CRM. Primary KPI: unique consented leads divided by unique eligible visitor conversations. Secondary metrics: qualification completion, CRM delivery, time to first human response, cost per conversation. Start with a proposed CAD 49/month plan and configurable allowance; do not hardcode commercial terms. Existing Utilmo billing is preferred if supported; otherwise use a hosted Stripe checkout and signed webhooks.

## 2. Architecture and infrastructure decision
Audit existing hosting, repository, database, auth, CI, UI components, secrets and model adapter. Reuse them if suitable. A single deployment serves all brokers. Suggested fallback stack: TypeScript/React dashboard, lightweight JS loader and isolated iframe widget, serverless API on existing Netlify OR Cloudflare Workers, PostgreSQL/Supabase, managed authentication. Google Cloud Console is not inherently required; a specific model/provider may require a cloud project or API account. No mandatory Claude dependency. Choose a lightweight model after benchmarking FR/EN accuracy, latency and measured cost; allow deterministic-only operation. Avoid vector DB and complex orchestration at launch.

Flow: website loader → public widget bootstrap → short-lived scoped conversation token → conversation API → validated state engine + FAQ/model adapter → durable lead + outbox transaction → CRM worker → Utilmo workflows → broker.

Use separate dev/staging/prod environments; never share production credentials with testing. Use managed queue or scheduled outbox worker. Set request timeouts, bounded retry, structured redacted logs and alerts. Version database migrations and provide rollback instructions. Provide .env.example with placeholders only.

## 3. Scope
MVP: onboarding, assistant configuration, FR/EN widget, buyer/seller/investor/valuation/visit/handover, global and custom FAQs, lead persistence, CRM adapter and delivery status, realtor dashboard, super-admin, subscription entitlements, privacy and consent. Future: verified Centris feed, live property search, booking with verified calendar availability, live agent chat, voice, additional CRMs. Do not scrape or republish listing data without permission.

## 4. Conversation state machine
States: new → intent_known → qualifying → contact_requested → consent_pending → lead_captured → completed/handover. FAQ responses can occur in any state. Never require a complete questionnaire before accepting a contact request. Explicit skip marks field skipped, not false. Changes replace earlier values only when clearly corrected. Allow multiple intentions (buy + sell). Ask one short question per turn, answer immediate question first, and never repeat known fields. Preserve language and field provenance (user-confirmed, extracted, corrected). Never infer contact details or consent.

| Intent | Minimum project fields for qualified status | Optional |
|---|---|---|
| Buyer | area, property type, approximate budget or timeline | financing, existing property, bedrooms |
| Seller | address or area, sale/valuation goal, timeline | property type, condition |
| Investor | area, investment type, budget or timeline | financing, objectives |
| Valuation | address or area, valuation request | type, sale timeline |
| Visit | listing ID/address/link and explicit request | availability preference |
| Handover/general | explicit request | summary |

All captured leads need name, one valid contact method, project intent and recorded permission for inquiry contact. Missing project fields = partial; all applicable minimum fields = qualified; explicit urgent contact/visit/evaluation = priority flag independent of qualification. No eligibility decisions. On first eligible contact persist immediately and enqueue CRM sync; update same lead on later turns. If visitor declines contact, continue answering without pressure. If model fails, show localized buttons and deterministic questions. Never claim synchronization before acknowledgement.

Model output must be typed JSON: {reply, language, intents[], extracted_fields[{key,value,evidence}], faq_ids[], handover_reason}. Validate schema and allowlisted fields, length/range, evidence from user message, no arbitrary tool execution. Server alone computes state, missing fields, consent, lead status and operations. Model cannot set tenant, consent, billing, CRM status or URLs. Escape untrusted text, limit context and prompt length. Rate-limit and bound tokens per turn.

## 5. Database design (logical PostgreSQL schema)
Use UUID PKs, timestamps UTC, tenant_id on every tenant-owned row, composite foreign keys including tenant_id where feasible. RLS with explicit membership checks; service roles only in isolated server processes. Store money as integer CAD cents or numeric with currency; never use floats.

| Table | Core fields / constraints |
|---|---|
| tenants | id, name, status, retention_days, locale, created_at |
| memberships | tenant_id, user_id, role; unique tenant/user |
| broker_profiles | tenant_id, name, agency, licence_scope, bio_fr/en, areas[], public_contact, website, privacy_url, booking_url |
| assistants | id, tenant_id, public_id unique random, status, theme_json, welcome_fr/en, enabled_intents, prompt_version |
| domains | assistant_id, tenant_id, hostname, verified_at; unique assistant/hostname |
| integrations | tenant_id, provider, encrypted_secret_ref, mapping_json, status, last_test_at |
| conversations | id, tenant_id, assistant_id, session_hash, locale, state, intent_json, collected_fields_json, started_at, last_seen_at, source_path |
| messages | id, tenant_id, conversation_id, role, content, model_metadata, created_at, client_message_id; unique conversation/client_message_id |
| leads | id, tenant_id, conversation_id, name, normalized_email, normalized_phone, intents, project_json, qualification_status, priority, summary, crm_contact_id, sync_status, revision |
| consents | id, tenant_id, lead_id, purpose, channel, granted, notice_version, recorded_at, evidence_ref |
| outbox | id, tenant_id, lead_id, revision, event_type, idempotency_key unique, status, attempts, next_attempt_at, last_error_code |
| knowledge_articles | id, nullable tenant_id for global, locale, topic, question, answer, source_url, review_due_at, status, version, paired_key |
| subscriptions | tenant_id, provider_ref, plan, status, period_end, allowance |
| usage_events | tenant_id, conversation_id, event_type, tokens_in/out, estimated_cost, occurred_at, dedupe_key |
| audit_logs | tenant_id, actor_id, action, resource_type, resource_id, redacted_metadata, created_at |

Deduplicate within tenant only; compare normalized email/phone and flag conflicts for review rather than merging distinct people. Use unique conversation lead linkage, outbox idempotency and revision control. Index tenant + timestamps, sync status + next_attempt_at, conversation messages and lookup fields. Implement deletion/export workflows with audit traces stripped of personal content. Define retention policy with privacy lead before launch.

## 6. Proposed internal API (not Utilmo endpoints)
- GET /widget/:publicId/bootstrap — public-safe branding, locales, enabled flows; domain allowlist; never secrets.
- POST /widget/:publicId/session — create/restore short-lived scoped session; abuse protection.
- POST /chat/:sessionId/messages — client message ID, text or selected action; returns reply, UI actions, state, delivery status. Verify token, tenant and session; idempotent.
- POST /chat/:sessionId/consent — explicit purpose/channel choice, notice version; server records event.
- GET /dashboard/metrics?from=&to= — tenant scoped, timezone-aware, bounded range.
- GET /dashboard/leads and /conversations — pagination, filters, role checks.
- PATCH /dashboard/assistant — allowlisted settings and validation.
- POST /dashboard/integration/test and /retry/:leadId — authorized, redacted outputs.
- CRUD /dashboard/knowledge — draft/publish workflow; broker edits own entries only.
- POST /billing/webhook — verify signature, event replay protection.
- Admin endpoints separately authorized; no arbitrary tenant switching from public parameters.

## 7. Utilmo CRM adapter contract
Adapter methods: testConnection(), findContact(normalized identifiers), upsertContact(lead, idempotencyKey), applyTags(), assignPipeline() if supported, triggerWorkflow() if supported. Return typed result with external ID and safe error category. Map to verified documentation only; create sandbox mock for tests. Confirm credential scopes, tenant association, rate limits, fields, tags, pipelines, webhook support, consent semantics and workflows. Do not assume the API supports all methods.

Suggested internal mapping: name/email/phone → standard contact; buyer/seller/investor → intent tags; city/address/property_type/budget/timeline/preapproval/property_to_sell → configured custom fields; source → Utilmo AI; source URL sanitized (strip query secrets); summary → note; consent → supported fields or controlled metadata. Store full transcript only where necessary and authorized. Do not push sensitive financial identifiers.

Persist lead and outbox in one transaction. Worker uses lock/lease, exponential backoff with jitter, capped attempts and dead-letter status. Treat 429/transient 5xx as retryable; validation/auth failures require configuration correction. On timeout after possible write, reconcile using provider idempotency or contact lookup before retrying; if uncertain mark manual review. Deliver revisions in order and prevent stale writes. CRM sync status: pending/syncing/synced/failed/manual_review. Automation fires once on initial capture, not each revision, and uses permission gates. Keep SMS/email in Utilmo wherever supported; use no independent marketing sender for MVP.

## 8. Widget UX and installation
Use an async loader such as <script src="https://YOUR_DEPLOYMENT/widget.js" data-assistant-id="PUBLIC_ID" async></script>. Public ID is not a credential. Prefer iframe isolation, restrictive CSP, origin-checked postMessage, and domain verification/allowlist; origin checks supplement auth, not replace it. Keyboard accessible launcher, focus management, screen-reader live regions, reduced motion, mobile safe areas, clear close/reset, locale toggle. Default FR Québec, detect EN. Buttons: Acheter, Vendre, Investir, Évaluation, Visite, Parler au courtier. Show AI identity, privacy link and inquiry permission notice before submission. Do not force consent to marketing. Preserve session only as permitted. Pass sanitized page context, never scrape unrelated form data. Show successful handover only after actual sync confirmation; pending state should be honest.

## 9. Realtor dashboard UX
Reuse existing Utilmo assistant navigation, typography and components after repository audit. Responsive, clean, no decorative AI imagery. Overview: conversations, unique leads, qualified leads, conversion rate, type breakdown, sync errors, date filter. Leads: search, type, status, summary, contact info, CRM link if verified, authorized retry/export. Conversations: list, transcript, extracted fields and timeline; mask sensitive content and restrict permissions. Knowledge: broker profile, services, territory, custom FAQs, draft/preview/publish; global knowledge read-only. Appearance: logo, colors, launcher, welcome, live preview. Integration: masked credentials, test status, field mapping, error explanations. Automation: CRM workflow mapping and opt-in behavior. Installation: copy snippet, domain verification, test widget. Account: plan, usage, subscription, privacy settings.

Onboarding: authenticate → broker profile → website/domain → connect CRM → choose branding → test with sample conversation in sandbox → activate. Offer explicit checklist, progress and reversible settings. Existing Utilmo clients should use SSO if verified available; otherwise separate auth initially. Do not claim ten-minute onboarding until measured.

Super-admin: tenant directory, lifecycle, entitlements, global FAQ review/publish, versioned prompts, model configuration, aggregate usage/cost, CRM error queue, audit logs. Support access to tenant personal data must be scoped, time-limited, audited and justified. No secrets in dashboard or logs.

## 10. Knowledge architecture
Load knowledge_base.json as paired FR/EN draft articles. Human review before publication; legal/tax/financing facts require current authoritative verification. Retrieval: match normalized FAQ terms/intents, rank relevant approved articles, include limited snippets in model context. Broker custom answers override factual broker info only, never compliance restrictions. Verified listing feed only if authorized. Unknown/outdated facts → broker or relevant professional. Maintain source URL, reviewed date, reviewer, expiry, version; expiry suppresses regulated claims until reviewed. Never fetch arbitrary visitor URLs server-side; protect import from SSRF and prompt injection. Website import optional, approved by broker, sanitized and treated as data.

## 11. Privacy and security
Before release, obtain Québec privacy/legal review including Law 25 obligations, privacy impact assessment, cross-border processing, service-provider agreements, notices, retention and access/deletion rights. Review CASL for messaging; inquiry response and marketing permissions are separate, honor withdrawals and unsubscribe. Do not collect SIN, banking credentials, IDs, protected characteristics or detailed financial records. Minimize transmission of personal data to model providers, use contractual data controls and redaction. Role-based auth, tenant tests, encrypted secrets, TLS, CSRF protection where applicable, CSP, XSS protection, abuse throttles, dependency scanning, audit and incident plan. Apply accessibility and fair housing principles. No broker impersonation, legal advice, automated eligibility, discriminatory neighborhood steering, guaranteed values or returns.

## 12. Billing and metrics
Entitlements server-side; configurable quotas, no hardcoded pricing. Count unique eligible human conversations once per defined session window (proposed 24h inactivity), exclude tests/bots. Count unique leads per tenant within reporting window; conversion numerator must be leads associated with counted conversations in the same cohort. Define qualified rate separately. Store actual token usage, model cost config and infrastructure usage; estimate costs, do not promise margin. At quota, use controlled fallback or pause per contract; never lose already captured leads. Payment failure grace and suspension policy configurable. Billing changes idempotent and auditable.

## 13. Implementation milestones
1. Repository audit and architecture decision record; identify blockers and migration strategy.
2. Tenant schema, auth, RLS, test fixtures and staging.
3. State engine, bilingual FAQs, model adapter and deterministic fallback.
4. Widget and accessibility; local test website.
5. Durable outbox, mock CRM, sandbox integration and mapping.
6. Realtor dashboard, onboarding, admin and knowledge publishing.
7. Entitlements, billing integration, analytics and monitoring.
8. Security/privacy review, regression, pilot with 3–5 brokers, deployment/rollback playbook.

Definition of done: automated acceptance tests pass, real sandbox CRM sync demonstrated, no tenant leakage, bilingual review complete, privacy review signed off, production secrets configured securely, monitoring and rollback tested. Production deployment requires explicit authorization. Provide README, architecture diagram, API contract, migrations, seed data, tests, admin guide and known limitations.

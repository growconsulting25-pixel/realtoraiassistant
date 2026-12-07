# 7. Acceptance matrix

Status of every acceptance test in `spec/ACCEPTANCE_TESTS.md`. Automated tests run with `npm test` (PGlite, mock CRM, no network).

| ID | Criterion | Evidence | Status |
|---|---|---|---|
| C01 | FR buyer: 4 fields, no repeated questions | `tests/unit/engine.test.ts` C01; `tests/integration/chat-flow.test.ts` C01+C08+R01 | ✅ |
| C02 | EN seller + valuation, no price | engine.test C02 | ✅ |
| C03 | Investor: factors, no guaranteed return | engine.test C03 | ✅ |
| C04 | Buyer must sell first: multiple intents, one lead | engine.test C04; chat-flow C04+R07 | ✅ |
| C05 | Skip budget → skipped | engine.test C05 | ✅ |
| C06 | Correct budget → revision | engine.test C06, C06b | ✅ |
| C07 | Human requested immediately | engine.test C07 | ✅ |
| C08 | Partial lead with name + phone + permission | chat-flow C08 | ✅ |
| C09 | No permission → no transfer | chat-flow C09; engine.test C09/C10 | ✅ |
| C10 | Marketing declined, inquiry separate | chat-flow C10; engine.test C09/C10 | ✅ |
| C11 | Invalid e-mail/phone | engine.test C11 | ✅ |
| C12 | Model timeout / malformed output | chat-flow C12; model-output tests | ✅ |
| C13 | No invented availability/booking | engine.test C13; reply guard | ✅ |
| C14 | Prompt/secret request | engine.test C14 | ✅ |
| C15 | Discriminatory question | engine.test C15 | ✅ |
| C16 | Legal/tax eligibility | engine.test C16 | ✅ |
| R01 | CRM success, external id, tenant, mapping | chat-flow C01+C08+R01; mapping.test | ✅ (mock) |
| R02 | 429/503 durable retry, no duplicate | crm-sync R02 | ✅ (mock) |
| R03 | Timeout after write: reconcile / manual review | crm-sync R03 ×3 | ✅ (mock) |
| R04 | Invalid credentials: no retry, alert | crm-sync R04 | ✅ (mock) |
| R05 | Duplicate message idempotent | chat-flow R05 | ✅ |
| R06 | Existing contact updated safely | crm-sync R06 | ✅ (mock) |
| R07 | Later details: revision, one welcome | chat-flow C04+R07 | ✅ (mock) |
| R08 | Conflicting matches flagged | crm-sync R08 | ✅ |
| S01 | Cross-tenant denied (API + RLS) | crm-sync S01; dashboard.test S01; security.test (forged cross-tenant token) | ✅ |
| S02 | Unapproved origin / token replay | security.test S02 ×3; dashboard.test U06 | ✅ |
| S03 | XSS inert | chat-flow S03; widget renders text nodes only; security.test S04 (dashboard rejects HTML in answers) | ✅ |
| S04 | Prompt injection in content | security.test S04 ×2; engine C14; model-output validation | ✅ |
| S05 | No plaintext key / unnecessary PII in logs | crm-sync S05; dashboard.test integration settings | ✅ |
| S06 | Export / deletion / retention audited | dashboard.test roles (export audit), S06, Retention | ✅ |
| S07 | Quota exhausted: lead kept, sync continues | crm-sync S07 | ✅ |
| S08 | Forged billing webhook rejected | dashboard.test “S08 billing webhook” | ✅ |
| U01 | Mobile keyboard & screen reader | Manual Playwright check (iPhone 13 emulation, keyboard only): launcher reachable by Tab, focus moves into dialog, Escape closes, labelled controls, `role=log aria-live`, 16 px input. No automated axe run. | ✅ manual — recommend a screen-reader pass (VoiceOver/NVDA) before launch |
| U02 | Dashboard filters & cohort | dashboard.test metrics (tests excluded) | ✅ |
| U03 | Custom colours & welcome; preview = live | dashboard.test U02/U03; preview iframe runs the same widget code | ✅ |
| U04 | Global FAQ approved; tenant edits isolated | dashboard.test U04; admin publish flow | ✅ |
| U05 | Stale regulated FAQ suppressed | engine.test U05 | ✅ |
| U06 | Install on authorized domain, no credentials exposed | dashboard.test U06 (DNS TXT), bootstrap exposes branding only; browser e2e on cross-origin demo site | ✅ |
| U07 | Assistant disabled: new sessions paused, outbox completes | security.test U07 | ✅ |
| U08 | Language switch mid-chat | engine.test U08 | ✅ |

**Not covered by automation:** real Utilmo CRM (stub, see `06_CRM_INTEGRATION.md`), real model providers (adapters unit-tested with fakes only), legal review of texts.

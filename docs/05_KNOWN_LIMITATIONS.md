# 5. Known limitations and open items

| # | Item | Impact | What unblocks it |
|---|---|---|---|
| 1 | **Utilmo CRM adapter is a stub** returning `not_implemented`. No endpoint, auth scheme or field name was invented. | Real realtors cannot sync to Utilmo CRM yet; the full flow works end-to-end against the mock CRM. | Utilmo API documentation + sandbox credentials → implement `src/crm/utilmo.ts` per `docs/06_CRM_INTEGRATION.md`. |
| 2 | Global knowledge base is imported **pending review**. In dev/tests it is published as a *DEV FIXTURE — not legally reviewed*. | Until reviewed, regulated questions get a referral to the broker / a professional instead of an answer. | A qualified reviewer approves each article in *Plateforme → Révision des réponses*. |
| 3 | Billing: provider-agnostic entitlements + a signed-webhook verifier (Stripe signature scheme). No Stripe account or SDK; plan changes are manual from the platform console. | No self-serve checkout. | Decide Utilmo billing vs Stripe; add the verifier for the chosen provider. |
| 4 | Model is optional. With `AI_PROVIDER=none` the assistant is fully deterministic (rule-based questions, FAQ matching). | Less conversational phrasing; qualification quality is unchanged (the state engine is authoritative). | Set an Anthropic or OpenAI-compatible key per environment; costs are tracked per tenant. |
| 5 | Transactional e-mail (password reset, invitations) is not implemented: accounts are created by Utilmo staff with a temporary password. | Realtors cannot reset their own password. | Use Utilmo CRM e-mail if it exposes one, else a single transactional e-mail provider. |
| 6 | One assistant per realtor account; team members per account are created directly in the database for now (roles owner/admin/agent/viewer are enforced). | No invitation UI. | Add a members page once e-mail (item 5) exists. |
| 7 | Listing data: the assistant never claims availability; listing references are captured as text. | No live MLS/Centris lookup. | Requires an authorized listing data source. |
| 8 | Rate limiting and conversation locks use Postgres (`rate_limits`). | Fine for the target scale; a high-traffic tenant may need tuning. | Adjust limits; no extra service needed. |
| 9 | Legal review: consent texts, AI disclosure and FAQ answers follow the spec but have **not** been reviewed by counsel (Law 25 / CASL / OACIQ). | Required before production. | Legal sign-off on `src/core/replies.ts` consent/disclosure strings and the published knowledge base. |
| 10 | Domain verification uses DNS TXT. A realtor without DNS access needs help (or `REQUIRE_DOMAIN_VERIFICATION=false` on a staging site only). | Onboarding friction. | Support process; optional future HTML-file verification. |

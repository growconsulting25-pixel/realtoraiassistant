# 6. Utilmo CRM integration

Implemented from Utilmo's developer documentation: **Inbound webhook** (`https://app.utilmo.com/docs/webhooks/index.html`).
Code: `src/crm/utilmo.ts`. No undocumented endpoint, field or behaviour is assumed.

## How it works
- Each realtor pastes their webhook link from Utilmo (*Profil → Webhook interne*) in the dashboard (*Utilmo CRM*). Only
  `https://app.utilmo.com/webhook/<token>` is accepted; the token is stored encrypted and never shown again.
- *Tester la connexion* calls the webhook **without lead data**: Utilmo answers with the agent id and `Empty Lead` and creates nothing.
- Each permitted lead is sent by **POST form-encoded** (documented) with these documented fields:
  `name`, `fname`, `lname`, `email`, `phone`, `lang` (f/e), `status=1`, `source`, `noty`, `type` (per project, configured by the realtor),
  `tags`, `message` (project summary), `comment` (consent: contact yes + notice version + date, marketing yes/no, page),
  `address`/`apartment` (property to sell, verified address), `property_mls` / `property_address` (property to visit), `meta` (JSON: project details, consent, idempotency key).
- Automations: `action_plan` is sent **once**, with the first delivery; `funnel_id` / `sms_funnel_id` only when the client **accepted marketing**.
- Responses (documented): `Lead Created: <id>` → new lead; `Lead already exists: <id>` → matched by e-mail or phone (no duplicate). The id is stored as `utilmo:<id>`.
- Errors (not documented by Utilmo, mapped conservatively): 429 → retry later; 5xx/network → retry with backoff (max 8); 401/403/404 → configuration error, no retry, admin alert; any other answer (e.g. `Empty Lead`) → validation error.

## Not used (yet), on purpose
- **Custom fields**: Utilmo's documentation says the payload structure for custom fields is not confirmed, so none are sent; all details are in `message` and `meta`.
- **API tokens** (`api-tokens.php`): not needed for the webhook. Useful later to read back contacts or update them; needs Utilmo's API documentation.
- Round-robin / `dispatch` assignment: available in the docs, not exposed in the dashboard yet.

## To confirm with Utilmo before production
HTTP status codes, rate limits and retry behaviour (the docs say they are not specified); whether a lead update (later project
details for an existing lead) updates `message`/`comment` or only custom fields ("retains its contact details").

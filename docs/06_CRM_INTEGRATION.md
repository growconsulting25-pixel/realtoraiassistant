# 6. Utilmo CRM integration — checklist

The product is wired end-to-end against the adapter contract in `src/crm/types.ts`. Only `src/crm/utilmo.ts` needs real code once Utilmo's API is documented. **Do not guess endpoints, field names or auth.**

## What the rest of the system already does

- Leads are written with an outbox row in the **same transaction** (no lost leads). Each revision has idempotency key `<leadId>:<revision>`.
- Worker: leases, `FOR UPDATE SKIP LOCKED`, in-order revisions per lead, backoff with jitter (30 s → 1 h), 8 attempts then dead-letter, reconciliation by `findContact` after a timeout when the CRM has no idempotency keys, manual review when several contacts match, conflicting e-mail/phone matches are never merged.
- Only leads with **explicit inquiry permission** are sent; marketing permission is sent as a separate flag and never inferred.
- Credentials are stored per realtor, AES-256-GCM encrypted, write-only (last 4 characters shown), never logged.
- Field mapping is configurable per realtor (custom field names, tag prefix, welcome workflow) from the dashboard.
- The welcome automation (e-mail/SMS sequences in Utilmo CRM) is triggered **once** per lead, on first successful delivery.

## Questions to answer from Utilmo's documentation

| Contract method | Need to know |
|---|---|
| `testConnection()` | Auth scheme (API key header? OAuth?), a cheap authenticated endpoint, account identifier to display. |
| `findContact({email, phone})` | Search by e-mail and by phone; phone format (E.164?); pagination; whether results can match several contacts. |
| `upsertContact(input, idempotencyKey, externalId)` | Create vs update endpoints; does the API accept an idempotency key (then set `capabilities.idempotentUpsert = true`)? Partial update semantics (must not erase unrelated fields). Custom field API names and types. Where to store consent (fields? notes? dedicated consent API?). Language field. Note/activity endpoint for the summary. |
| `applyTags(id, tags)` | Tag API, whether tags must pre-exist, max length. |
| `triggerWorkflow(id, workflow)` | How to enrol a contact in an automation/sequence; whether enrolment is idempotent; how SMS consent is represented (CASL). |
| Errors | Status codes for rate limiting (and `Retry-After`), validation, auth, server errors → map to `rate_limited`, `validation`, `auth`, `transient`, `timeout`. |
| Limits | Rate limits per key/account; payload limits; timeouts. |
| Webhooks (optional) | If Utilmo can notify contact deletion/unsubscribe, add a signed webhook to honour it. |

## Implementation steps

1. Implement `UtilmoCrmAdapter` with `fetch` (no SDK needed), a per-call timeout, and the error mapping above. Never log request bodies.
2. Set `capabilities` truthfully.
3. Mark the provider `available: true` in `getIntegration` (`src/server/dashboard-api.ts`).
4. Add contract tests with recorded sandbox responses (no live calls in CI), mirroring `tests/integration/crm-sync.test.ts` (R01–R08).
5. Run the acceptance suite against the **sandbox** on staging, then enable for one pilot realtor.

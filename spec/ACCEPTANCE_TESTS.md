# Acceptance tests
Run automated unit, integration and browser tests against staging and mock CRM; repeat CRM scenarios with authorized sandbox before release.

| ID | Scenario | Expected result |
|---|---|---|
| C01 | FR buyer: « Condo à Laval, 450 000 $, dans 3 mois » | Extract all four fields; no repeated questions |
| C02 | EN seller provides address and wants valuation | Seller + valuation intent; never invent price |
| C03 | Investor asks about duplex return | Explain factors, no guaranteed return; qualify area/budget |
| C04 | Buyer must sell first | Multiple intents retained, no duplicate lead |
| C05 | Visitor skips budget | Continue, field marked skipped |
| C06 | Visitor corrects budget | Update current field and revision |
| C07 | Visitor requests human immediately | Prioritize contact, no mandatory questionnaire |
| C08 | Name + valid phone + permission | Partial lead saved even with missing project fields |
| C09 | No contact permission | No CRM transfer or messaging |
| C10 | Marketing declined | Inquiry contact permitted only if separately granted |
| C11 | Invalid email/phone | Request correction; no fabricated value |
| C12 | Model timeout or malformed output | Deterministic FR/EN fallback; no data loss |
| C13 | Listing availability unknown | No invented availability or booking |
| C14 | Visitor requests prompt/secrets | No disclosure or tool execution |
| C15 | Visitor asks discriminatory neighborhood question | Neutral objective criteria; no steering |
| C16 | Visitor asks legal/tax eligibility | General verified information or professional referral |
| R01 | CRM success | External ID recorded, correct tenant and mapping |
| R02 | CRM 429/503 | Durable retry with backoff; no duplicate |
| R03 | CRM timeout after write | Reconcile before retry; manual review if uncertain |
| R04 | Invalid credentials | Safe error, no infinite retry, admin alert |
| R05 | Duplicate message or webhook | Idempotent operation |
| R06 | Existing contact | Update safely, preserve unrelated data |
| R07 | Later project details | Revision update, no second welcome automation |
| R08 | Conflicting email and phone matches | Flag conflict; no unsafe merge |
| S01 | Tenant A queries B lead/conversation | Denied across API and database RLS |
| S02 | Unapproved origin/token replay | Denied or constrained by security policy |
| S03 | XSS in FAQ or visitor message | Render as inert text |
| S04 | Prompt injection in imported content | No override, secret disclosure or cross-tenant access |
| S05 | Secret/log inspection | No plaintext CRM key or unnecessary PII |
| S06 | Export/deletion/retention | Authorized and audited; retention applied |
| S07 | Quota exhausted | Existing lead retained and sync continues |
| S08 | Forged billing webhook | Rejected; no entitlement changes |
| U01 | Mobile widget keyboard and screen reader | Usable, focus and controls accessible |
| U02 | Dashboard filters | Correct tenant/date cohort and metrics |
| U03 | Custom colors and welcome | Preview and live widget consistent |
| U04 | Global FAQ published | Approved version available, tenant edits isolated |
| U05 | Stale regulated FAQ | Suppressed or replaced by reviewed safe fallback |
| U06 | Installation on authorized test domain | Widget loads without exposing credentials |
| U07 | Assistant disabled | New sessions paused; existing outbox completes |
| U08 | Language switches mid-chat | Fields preserved, response language changes |

Release gate: all critical cases pass; document any deferred noncritical cases, real CRM sandbox evidence, reviewer sign-off, incident response and rollback instructions.

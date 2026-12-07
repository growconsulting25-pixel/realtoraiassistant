import type { CrmAdapter } from "./types";

/**
 * Utilmo CRM adapter — NOT IMPLEMENTED ON PURPOSE.
 * No Utilmo API documentation or sandbox credentials were provided, so no endpoint, field name, auth scheme
 * or rate limit is assumed here. Every method returns `not_implemented` (treated as a configuration error,
 * never retried). Implement against the verified documentation; see docs/06_CRM_INTEGRATION.md for the checklist.
 */
export class UtilmoCrmAdapter implements CrmAdapter {
  readonly provider = "utilmo";
  readonly capabilities = { idempotentUpsert: false, tags: false, pipelines: false, workflows: false };
  private no = async () => ({ ok: false as const, category: "not_implemented" as const });
  testConnection = this.no;
  findContact = this.no;
  upsertContact = this.no;
  applyTags = this.no;
  triggerWorkflow = this.no;
}

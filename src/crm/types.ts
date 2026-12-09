/** CRM adapter contract (spec §7). Map to verified provider documentation only. */
export type CrmErrorCategory = "rate_limited" | "transient" | "timeout" | "auth" | "validation" | "not_implemented" | "unknown";
export type CrmResult<T> = { ok: true; value: T } | { ok: false; category: CrmErrorCategory; retryAfterSec?: number };

export interface CrmContactInput {
  name: string;
  email: string | null;
  phone: string | null;
  language: "fr" | "en";
  tags: string[];
  customFields: Record<string, string | number | null>;
  note: string;
  source: string;
  sourceUrl: string | null;
  consent: { inquiry: boolean; marketing: boolean; noticeVersion: string; recordedAt: string };
  intents?: string[];
  project?: Record<string, string | number | null>;
  /** True until the welcome automation has been requested once for this lead. */
  firstDelivery?: boolean;
}

export interface CrmCapabilities { idempotentUpsert: boolean; tags: boolean; pipelines: boolean; workflows: boolean; /** automations are requested inside upsertContact (first delivery) */ welcomeOnUpsert?: boolean }

export interface CrmAdapter {
  readonly provider: string;
  readonly capabilities: CrmCapabilities;
  testConnection(): Promise<CrmResult<{ account: string }>>;
  findContact(ids: { email: string | null; phone: string | null }): Promise<CrmResult<{ ids: string[] }>>;
  /** Create or update. When `externalId` is known the provider updates that contact; unrelated data is preserved. */
  upsertContact(input: CrmContactInput, idempotencyKey: string, externalId?: string | null): Promise<CrmResult<{ id: string; created: boolean }>>;
  applyTags(id: string, tags: string[]): Promise<CrmResult<true>>;
  triggerWorkflow(id: string, workflow: string): Promise<CrmResult<true>>;
}

export const RETRYABLE: CrmErrorCategory[] = ["rate_limited", "transient", "timeout"];

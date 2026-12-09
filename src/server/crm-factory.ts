import { MockCrmAdapter, type MockRecord, type MockStore } from "../crm/mock";
import { parseWebhookToken, UtilmoCrmAdapter, type UtilmoSettings } from "../crm/utilmo";
import type { CrmAdapter } from "../crm/types";
import { decrypt } from "./crypto";
import { service } from "./db";

/** Mock CRM storage in Postgres (platform table) so dev/staging can show external IDs across invocations. */
export class DbMockStore implements MockStore {
  async find(account: string, q: { email?: string | null; phone?: string | null; key?: string; id?: string }) {
    const r = await service().query<MockRecord>(`SELECT * FROM mock_crm_contacts WHERE account = $1 AND (id = $2 OR $3 = ANY(idempotency_keys) OR (email IS NOT NULL AND email = $4) OR (phone IS NOT NULL AND phone = $5))`,
      [account, q.id ?? null, q.key ?? null, q.email ?? null, q.phone ?? null]);
    return r.rows;
  }
  async save(r: MockRecord) {
    await service().query(`INSERT INTO mock_crm_contacts (id, account, email, phone, data, tags, workflows, idempotency_keys, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
      ON CONFLICT (id) DO UPDATE SET email=$3, phone=$4, data=$5, tags=$6, workflows=$7, idempotency_keys=$8, updated_at=now()`,
      [r.id, r.account, r.email, r.phone, JSON.stringify(r.data), r.tags, r.workflows, r.idempotency_keys]);
  }
}

let mockStore: MockStore = new DbMockStore();
export function setMockStore(s: MockStore) { mockStore = s; }

export function createAdapter(integration: { provider: string; encrypted_secret: string | null; mapping_json?: { utilmo?: UtilmoSettings } | null }): CrmAdapter | null {
  if (!integration.encrypted_secret) return null;
  const secretValue = decrypt(integration.encrypted_secret);
  if (integration.provider === "mock") return new MockCrmAdapter(secretValue, mockStore);
  if (integration.provider === "utilmo") { const t = parseWebhookToken(secretValue); return t ? new UtilmoCrmAdapter(t, integration.mapping_json?.utilmo ?? {}) : null; }
  return null;
}

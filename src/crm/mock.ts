/**
 * Mock CRM (sandbox stand-in) used in dev, staging and tests. It mimics the behaviours the worker must handle:
 * idempotency keys, contact lookup, partial updates that preserve unrelated data, tags, workflows,
 * and injectable faults (429/503/timeout-after-write/auth). It makes no network calls.
 */
import { createHash, randomUUID } from "node:crypto";
import type { CrmAdapter, CrmContactInput, CrmErrorCategory, CrmResult } from "./types";

export interface MockRecord { id: string; account: string; email: string | null; phone: string | null; data: Record<string, unknown>; tags: string[]; workflows: string[]; idempotency_keys: string[] }
export interface MockStore {
  find(account: string, q: { email?: string | null; phone?: string | null; key?: string; id?: string }): Promise<MockRecord[]>;
  save(r: MockRecord): Promise<void>;
}

export class MemoryMockStore implements MockStore {
  rows = new Map<string, MockRecord>();
  async find(account: string, q: { email?: string | null; phone?: string | null; key?: string; id?: string }) {
    return [...this.rows.values()].filter((r) => r.account === account && ((q.id && r.id === q.id) || (q.key && r.idempotency_keys.includes(q.key)) || (q.email && r.email === q.email) || (q.phone && r.phone === q.phone))).map((r) => structuredClone(r));
  }
  async save(r: MockRecord) { this.rows.set(r.id, structuredClone(r)); }
}

/** Fault script per mock account, consumed one entry per call (tests R02–R04). */
export type MockFault = CrmErrorCategory | "timeout_after_write";
const faults = new Map<string, MockFault[]>();
export function setMockFaults(secret: string, list: MockFault[]) { faults.set(accountOf(secret), [...list]); }
export function clearMockFaults() { faults.clear(); }
export const accountOf = (secret: string) => createHash("sha256").update("mock:" + secret).digest("hex").slice(0, 16);

export class MockCrmAdapter implements CrmAdapter {
  readonly provider = "mock";
  readonly capabilities: { idempotentUpsert: boolean; tags: boolean; pipelines: boolean; workflows: boolean };
  readonly calls: string[] = [];
  private account: string;
  /** A credential starting with "mock_noidem_" simulates a CRM without idempotency keys (reconciliation by lookup). */
  constructor(private secret: string, private store: MockStore) {
    this.account = accountOf(secret);
    this.capabilities = { idempotentUpsert: !secret.startsWith("mock_noidem_"), tags: true, pipelines: false, workflows: true };
  }

  private fault(op: string): MockFault | null {
    this.calls.push(op);
    if (!this.secret.startsWith("mock_") || this.secret.startsWith("mock_invalid")) return "auth";
    const f = faults.get(this.account);
    return f?.length ? f.shift()! : null;
  }
  private err<T>(category: CrmErrorCategory): CrmResult<T> { return { ok: false, category, ...(category === "rate_limited" ? { retryAfterSec: 1 } : {}) }; }

  async testConnection() { const f = this.fault("test"); return f && f !== "timeout_after_write" ? this.err<{ account: string }>(f) : { ok: true as const, value: { account: `mock-${this.account.slice(0, 6)}` } }; }

  async findContact(ids: { email: string | null; phone: string | null }) {
    const f = this.fault("find"); if (f && f !== "timeout_after_write") return this.err<{ ids: string[] }>(f);
    const rows = await this.store.find(this.account, { email: ids.email, phone: ids.phone });
    return { ok: true as const, value: { ids: [...new Set(rows.map((r) => r.id))] } };
  }

  async upsertContact(input: CrmContactInput, key: string, externalId?: string | null) {
    const f = this.fault("upsert");
    if (f && f !== "timeout_after_write") return this.err<{ id: string; created: boolean }>(f);
    if (!input.email && !input.phone) return this.err<{ id: string; created: boolean }>("validation");
    const replay = this.capabilities.idempotentUpsert ? (await this.store.find(this.account, { key }))[0] : undefined;
    if (replay) return { ok: true as const, value: { id: replay.id, created: false } }; // idempotent replay: no duplicate
    // Without an external ID, a CRM lacking idempotency creates a new record (the worker must reconcile first).
    const existing = externalId ? (await this.store.find(this.account, { id: externalId }))[0] : this.capabilities.idempotentUpsert ? (await this.store.find(this.account, { email: input.email, phone: input.phone }))[0] : undefined;
    const rec: MockRecord = existing ?? { id: "mock_" + randomUUID(), account: this.account, email: null, phone: null, data: {}, tags: [], workflows: [], idempotency_keys: [] };
    rec.email = input.email ?? rec.email; rec.phone = input.phone ?? rec.phone;
    // Merge: fields not sent are preserved (R06).
    rec.data = { ...rec.data, name: input.name, language: input.language, source: input.source, source_url: input.sourceUrl, note: input.note, consent: input.consent, ...Object.fromEntries(Object.entries(input.customFields).filter(([, v]) => v !== null)) };
    rec.idempotency_keys = [...rec.idempotency_keys, key];
    await this.store.save(rec);
    if (f === "timeout_after_write") return this.err<{ id: string; created: boolean }>("timeout"); // the write happened, the caller doesn't know
    return { ok: true as const, value: { id: rec.id, created: !existing } };
  }

  async applyTags(id: string, tags: string[]) {
    const f = this.fault("tags"); if (f && f !== "timeout_after_write") return this.err<true>(f);
    const r = (await this.store.find(this.account, { id }))[0]; if (!r) return this.err<true>("validation");
    r.tags = [...new Set([...r.tags, ...tags])]; await this.store.save(r);
    return { ok: true as const, value: true as const };
  }

  async triggerWorkflow(id: string, workflow: string) {
    const f = this.fault("workflow"); if (f && f !== "timeout_after_write") return this.err<true>(f);
    const r = (await this.store.find(this.account, { id }))[0]; if (!r) return this.err<true>("validation");
    r.workflows = [...r.workflows, workflow]; await this.store.save(r);
    return { ok: true as const, value: true as const };
  }
}

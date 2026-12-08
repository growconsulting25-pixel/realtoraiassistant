import { setDb } from "../../src/server/db";
import { createLocalDb } from "../../src/server/pglite";
import { setMockStore } from "../../src/server/crm-factory";
import { MemoryMockStore, clearMockFaults } from "../../src/crm/mock";
import { createTenant, importGlobalKnowledge, type NewTenant } from "../../src/server/provision";
import { invalidateAssistants } from "../../src/server/assistants";
import { createSession, handleConsent, handleMessage, handleStatus } from "../../src/server/chat";
import { setModelOverride } from "../../src/providers";
import { setAddressProvider, type AddressProvider } from "../../src/server/address";
import type { PGlite } from "@electric-sql/pglite";

export const HOST = "http://localhost:3000";
let n = 0;

export async function setup() {
  const { db, pg } = await createLocalDb();
  setDb(db);
  const store = new MemoryMockStore();
  setMockStore(store);
  clearMockFaults();
  setModelOverride(null); // deterministic-only unless a test injects a fake model
  setAddressProvider(fakeAddresses); // never call the government geocoder from tests
  invalidateAssistants();
  await importGlobalKnowledge("spec/knowledge_base.json", { publishAsDevFixture: true });
  return { db, pg: pg as PGlite, store, bg: [] as Promise<unknown>[] };
}

export async function tenant(over: Partial<NewTenant> = {}) {
  n++;
  return createTenant({ name: `Courtier ${n}`, slug: `courtier-${n}-${Date.now() % 100000}`, status: "active", mockCrmSecret: `mock_t${n}_secret`,
    broker: { name: `Courtier ${n}`, agency: "Agence Test", areas: ["Laval"], publicEmail: `broker${n}@example.test`, publicPhone: "+15145550100" }, ...over });
}

const cid = () => "c" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

export class Visitor {
  token = ""; conversationId = ""; last: any = null;
  constructor(public publicId: string, public bg: Promise<unknown>[]) {}
  ctx() { return { ip: "10.1.2.3", selfHost: "localhost:8888", waitUntil: (p: Promise<unknown>) => { this.bg.push(p); } }; }
  async start(body: Record<string, unknown> = {}) {
    const r = await createSession(new Request("http://localhost:8888/api/widget/x/session", { method: "POST", body: JSON.stringify({ hostOrigin: HOST, path: "/proprietes?utm=x&token=secret", ...body }) }), this.publicId, this.ctx());
    const j = await r.json(); this.token = j.token; this.conversationId = j.conversationId; this.last = j; return j;
  }
  private req(path: string, body?: unknown, method = "POST") {
    return new Request(`http://localhost:8888/api/chat/${this.conversationId}/${path}`, { method, headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  }
  async say(text: string, clientMessageId = cid()) {
    const r = await handleMessage(this.req("messages", { clientMessageId, text }), this.conversationId, this.ctx());
    this.last = await r.json(); await this.flush(); return this.last;
  }
  async act(action: Record<string, unknown>, clientMessageId = cid()) {
    const r = await handleMessage(this.req("messages", { clientMessageId, action }), this.conversationId, this.ctx());
    this.last = await r.json(); await this.flush(); return this.last;
  }
  async consent(inquiry: boolean, marketing: boolean, clientMessageId = cid()) {
    const r = await handleConsent(this.req("consent", { clientMessageId, inquiry, marketing }), this.conversationId, this.ctx());
    this.last = await r.json(); await this.flush(); return this.last;
  }
  async status() { return (await handleStatus(this.req("status", undefined, "GET"), this.conversationId)).json(); }
  async flush() { await Promise.all(this.bg.splice(0)); }
}

/** Stand-in for Adresses Québec with the response shapes observed on the live service. */
export const REAL_ADDRESS = { text: "1000 rue Sherbrooke Ouest, Montréal H3A3G4", key: "magic-key-1000-sherbrooke" };
export const fakeAddresses: AddressProvider = {
  async suggest(q) { return /sherbrooke/i.test(q) ? [REAL_ADDRESS] : []; },
  async verify(text, key) {
    return key === REAL_ADDRESS.key && text === REAL_ADDRESS.text
      ? { label: REAL_ADDRESS.text, postalCode: "H3A3G4", city: "Montréal", lat: 45.50255, lon: -73.57504, source: "adresses-quebec" } : null;
  },
};

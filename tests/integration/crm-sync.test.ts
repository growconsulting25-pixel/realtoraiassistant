import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setup, tenant, Visitor } from "../helpers/harness";
import { clearMockFaults, setMockFaults } from "../../src/crm/mock";
import { processOutbox } from "../../src/server/outbox";
import { service, withTenant } from "../../src/server/db";
import { setModelOverride } from "../../src/providers";

let env: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { env = await setup(); });
beforeEach(() => clearMockFaults());

const q = async (sql: string, p: unknown[] = []) => (await service().query<any>(sql, p)).rows;
const due = async (leadId: string) => service().query(`UPDATE outbox SET next_attempt_at = now() WHERE lead_id = $1 AND status = 'retry'`, [leadId]);

/** A visitor who goes straight to "talk to the broker" and grants permission. */
async function capture(publicId: string, name: string, email: string | null, phone: string | null) {
  const v = new Visitor(publicId, env.bg);
  await v.start(); await v.say("Je veux parler au courtier"); await v.say(name);
  await v.say([email, phone].filter(Boolean).join(" et "));
  await v.consent(true, false);
  const lead = (await q(`SELECT * FROM leads WHERE conversation_id=$1`, [v.conversationId]))[0];
  return { v, lead };
}

describe("CRM delivery (R02–R08)", () => {
  it("R02 429 then 503: durable retry with backoff, exactly one CRM contact", async () => {
    const secret = "mock_r02_secret";
    const t = await tenant({ mockCrmSecret: secret });
    setMockFaults(secret, ["rate_limited", "transient"]);
    const { lead } = await capture(t.publicId, "Ana Lopez", "ana@example.com", null);
    let job = (await q(`SELECT * FROM outbox WHERE lead_id=$1`, [lead.id]))[0];
    expect(job).toMatchObject({ status: "retry", attempts: 1, last_error_code: "rate_limited" });
    expect(new Date(job.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
    await processOutbox({ tenantId: t.tenantId }); // not due yet: nothing happens
    expect((await q(`SELECT attempts FROM outbox WHERE id=$1`, [job.id]))[0].attempts).toBe(1);
    await due(lead.id); await processOutbox({ tenantId: t.tenantId });
    job = (await q(`SELECT * FROM outbox WHERE id=$1`, [job.id]))[0];
    expect(job).toMatchObject({ status: "retry", attempts: 2, last_error_code: "transient" });
    await due(lead.id); await processOutbox({ tenantId: t.tenantId });
    expect((await q(`SELECT status FROM outbox WHERE id=$1`, [job.id]))[0].status).toBe("synced");
    expect([...env.store.rows.values()].filter((r) => r.email === "ana@example.com")).toHaveLength(1);
  });

  it("R03 timeout after write (idempotent CRM): retry replays the same key, no duplicate", async () => {
    const secret = "mock_r03_secret";
    const t = await tenant({ mockCrmSecret: secret });
    setMockFaults(secret, ["timeout_after_write"]);
    const { lead } = await capture(t.publicId, "Bob Chen", "bob@example.com", null);
    expect((await q(`SELECT status, last_error_code FROM outbox WHERE lead_id=$1`, [lead.id]))[0]).toMatchObject({ status: "retry", last_error_code: "timeout" });
    await due(lead.id); await processOutbox({ tenantId: t.tenantId });
    expect((await q(`SELECT sync_status FROM leads WHERE id=$1`, [lead.id]))[0].sync_status).toBe("synced");
    expect([...env.store.rows.values()].filter((r) => r.email === "bob@example.com")).toHaveLength(1);
  });

  it("R03 timeout after write (CRM without idempotency keys): reconciles by lookup before retrying", async () => {
    const secret = "mock_noidem_r03";
    const t = await tenant({ mockCrmSecret: secret });
    setMockFaults(secret, ["timeout_after_write"]);
    const { lead } = await capture(t.publicId, "Cara Diaz", "cara@example.com", null);
    await due(lead.id); await processOutbox({ tenantId: t.tenantId });
    expect([...env.store.rows.values()].filter((r) => r.email === "cara@example.com")).toHaveLength(1);
    expect((await q(`SELECT sync_status FROM leads WHERE id=$1`, [lead.id]))[0].sync_status).toBe("synced");
  });

  it("R03 uncertain reconciliation (several matches) goes to manual review", async () => {
    const secret = "mock_noidem_amb";
    const t = await tenant({ mockCrmSecret: secret });
    const { accountOf } = await import("../../src/crm/mock");
    for (const id of ["x1", "x2"]) await env.store.save({ id: "pre_" + id, account: accountOf(secret), email: "dee@example.com", phone: null, data: {}, tags: [], workflows: [], idempotency_keys: [] });
    setMockFaults(secret, ["timeout"]);
    const { lead } = await capture(t.publicId, "Dee Park", "dee@example.com", null);
    await due(lead.id); await processOutbox({ tenantId: t.tenantId });
    expect((await q(`SELECT status, last_error_code FROM outbox WHERE lead_id=$1`, [lead.id]))[0]).toMatchObject({ status: "manual_review", last_error_code: "reconcile_ambiguous" });
  });

  it("R04 invalid credentials: safe error, no retry, integration flagged, admin alert", async () => {
    const t = await tenant({ mockCrmSecret: "mock_invalid_key" });
    const { lead } = await capture(t.publicId, "Eve Noel", "eve@example.com", null);
    const job = (await q(`SELECT * FROM outbox WHERE lead_id=$1`, [lead.id]))[0];
    expect(job).toMatchObject({ status: "failed", attempts: 1, last_error_code: "auth" });
    await processOutbox({ tenantId: t.tenantId });
    expect((await q(`SELECT attempts FROM outbox WHERE id=$1`, [job.id]))[0].attempts).toBe(1);
    expect((await q(`SELECT status, last_error_code FROM integrations WHERE tenant_id=$1`, [t.tenantId]))[0]).toEqual({ status: "error", last_error_code: "auth" });
    expect((await q(`SELECT action FROM audit_logs WHERE tenant_id=$1`, [t.tenantId])).map((r: any) => r.action)).toContain("alert.integration_error");
  });

  it("R06 existing CRM contact is updated safely, unrelated data preserved", async () => {
    const secret = "mock_r06_secret";
    const t = await tenant({ mockCrmSecret: secret });
    const { accountOf } = await import("../../src/crm/mock");
    await env.store.save({ id: "existing_1", account: accountOf(secret), email: "fay@example.com", phone: null, data: { agent_notes: "Client VIP", name: "Fay" }, tags: ["vip"], workflows: [], idempotency_keys: [] });
    const { lead } = await capture(t.publicId, "Fay Rivard", "fay@example.com", null);
    const after = (await q(`SELECT crm_contact_id FROM leads WHERE id=$1`, [lead.id]))[0];
    expect(after.crm_contact_id).toBe("existing_1");
    const rec = env.store.rows.get("existing_1")!;
    expect(rec.data).toMatchObject({ agent_notes: "Client VIP", name: "Fay Rivard" });
    expect(rec.tags).toEqual(expect.arrayContaining(["vip", "utilmo-ai:handover"]));
  });

  it("R08 conflicting email and phone matches: flagged for review, never merged or sent", async () => {
    const t = await tenant({ mockCrmSecret: "mock_r08_secret" });
    await capture(t.publicId, "Gil One", "gil@example.com", "514 555 0101");
    await capture(t.publicId, "Hal Two", "hal@example.com", "514 555 0202");
    const before = env.store.rows.size;
    const { lead } = await capture(t.publicId, "Mixed Person", "gil@example.com", "514 555 0202");
    expect(lead).toMatchObject({ sync_status: "manual_review", conflict_reason: "email_phone_match_different_contacts" });
    expect(env.store.rows.size).toBe(before);
  });
});

describe("tenant isolation and security (S01, S05, S07)", () => {
  it("S01 tenant A cannot read or write tenant B rows (database RLS) nor use B's conversation via the API", async () => {
    const a = await tenant(), b = await tenant();
    const { lead: leadB, v: vB } = await capture(b.publicId, "Ines Bell", "ines@example.com", null);
    const seen = await withTenant(a.tenantId, async (tx) => ({
      leads: (await tx.query(`SELECT id FROM leads WHERE id = $1`, [leadB.id])).rows.length,
      convs: (await tx.query(`SELECT id FROM conversations WHERE id = $1`, [vB.conversationId])).rows.length,
      msgs: (await tx.query(`SELECT id FROM messages WHERE conversation_id = $1`, [vB.conversationId])).rows.length,
      all: (await tx.query(`SELECT DISTINCT tenant_id FROM leads`)).rows.map((r: any) => r.tenant_id),
    }));
    expect(seen).toEqual({ leads: 0, convs: 0, msgs: 0, all: [] });
    await expect(withTenant(a.tenantId, (tx) => tx.query(`INSERT INTO audit_logs (tenant_id, action) VALUES ($1, 'x')`, [b.tenantId]))).rejects.toThrow(/row-level security/);
    const upd = await withTenant(a.tenantId, (tx) => tx.query(`UPDATE leads SET name='hacked' WHERE id=$1 RETURNING id`, [leadB.id]));
    expect(upd.rows).toHaveLength(0);
    // A token issued for tenant A's conversation cannot address tenant B's conversation.
    const vA = new Visitor(a.publicId, env.bg); await vA.start();
    vA.conversationId = vB.conversationId;
    await expect(vA.say("bonjour")).rejects.toThrow(/invalid_session/);
  });

  it("S05 no plaintext CRM key in the database or logs; logs carry no visitor PII", async () => {
    const secret = "mock_s05_supersecret";
    const lines: string[] = [];
    const spies = (["log", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); }));
    setModelOverride({ name: "fail", complete: async () => { throw new Error("boom jill@example.com 514-555-0123"); } });
    const t = await tenant({ mockCrmSecret: secret });
    setMockFaults(secret, ["rate_limited"]);
    await capture(t.publicId, "Jill Kay", "jill@example.com", "514 555 0123");
    setModelOverride(null);
    spies.forEach((s) => s.mockRestore());
    const row = (await q(`SELECT encrypted_secret, secret_hint FROM integrations WHERE tenant_id=$1`, [t.tenantId]))[0];
    expect(row.encrypted_secret).not.toContain(secret);
    expect(row.secret_hint).toBe("cret");
    const all = lines.join("\n");
    expect(all).not.toMatch(/jill@example\.com|555.?0123|supersecret/);
  });

  it("S07 quota exhausted: deterministic mode keeps answering; pause mode stops new sessions; captured leads still sync", async () => {
    const t = await tenant({ allowance: 1 });
    const { lead } = await capture(t.publicId, "Kim Lee", "kim@example.com", null); // uses the only counted conversation
    expect(lead.sync_status).toBe("synced");
    let called = false;
    setModelOverride({ name: "spy", complete: async () => { called = true; throw new Error("x"); } });
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Condo à Laval");
    expect(called).toBe(false); // over quota: no model spend
    expect(v.last.reply).toBeTruthy();
    setModelOverride(null);
    await service().query(`UPDATE subscriptions SET over_quota_mode='pause' WHERE tenant_id=$1`, [t.tenantId]);
    const v2 = new Visitor(t.publicId, env.bg);
    const s = await v2.start();
    expect(s.paused).toBe(true);
    expect(s.ui[0]).toMatchObject({ type: "contact_alternative" });
  });
});

describe("Utilmo webhook connector end to end", () => {
  it("lead is delivered once with the documented fields; welcome automation only on the first delivery", async () => {
    const { setUtilmoFetch } = await import("../../src/crm/utilmo");
    const { encrypt } = await import("../../src/server/crypto");
    const posts: URLSearchParams[] = [];
    setUtilmoFetch(async (_u, init) => { posts.push(new URLSearchParams(String(init.body))); return { status: 200, text: async () => posts.length === 1 ? "Lead Created: 555" : "Lead already exists: 555", headers: { get: () => null } }; });
    try {
      const t = await tenant({ mockCrmSecret: undefined });
      await withTenant(t.tenantId, (tx) => tx.query(`INSERT INTO integrations (tenant_id, provider, encrypted_secret, secret_hint, mapping_json, status) VALUES ($1,'utilmo',$2,'oken',$3,'untested')`,
        [t.tenantId, encrypt("ndP0mVbBTestTok3n"), JSON.stringify({ utilmo: { actionPlan: "42" } })]));
      const { v, lead } = await capture(t.publicId, "Lea Roy", "lea@example.com", null);
      expect(lead).toBeTruthy();
      const row = (await q(`SELECT crm_contact_id, sync_status, welcome_triggered_at FROM leads WHERE id=$1`, [lead.id]))[0];
      expect(row).toMatchObject({ crm_contact_id: "utilmo:555", sync_status: "synced" });
      expect(row.welcome_triggered_at).not.toBeNull();
      expect(Object.fromEntries(posts[0])).toMatchObject({ fname: "Lea", lname: "Roy", email: "lea@example.com", action_plan: "42", status: "1" });
      await v.say("Je veux aussi acheter un condo à Laval");
      await processOutbox({ tenantId: t.tenantId });
      expect(posts.length).toBeGreaterThanOrEqual(2);
      expect(posts[posts.length - 1].has("action_plan")).toBe(false); // no second welcome
    } finally { setUtilmoFetch(null); }
  });
});

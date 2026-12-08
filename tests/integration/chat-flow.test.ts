import { beforeAll, describe, expect, it } from "vitest";
import { setup, tenant, Visitor } from "../helpers/harness";
import { setModelOverride } from "../../src/providers";
import { ModelError, type ModelProvider } from "../../src/providers/types";
import { service } from "../../src/server/db";

let env: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { env = await setup(); });

const leadCount = async (tenantId: string) => Number((await service().query<{ n: string }>(`SELECT count(*) n FROM leads WHERE tenant_id=$1`, [tenantId])).rows[0].n);

describe("end-to-end conversation through the public API", () => {
  it("C01 + C08 + R01: qualified buyer → consent → lead synced to mock CRM with correct tenant and mapping", async () => {
    const t = await tenant();
    const v = new Visitor(t.publicId, env.bg);
    const s = await v.start();
    expect(s.reply).toMatch(/assistant virtuel \(IA\)/);
    await v.say("Condo à Laval, 450 000 $, dans 3 mois");
    expect(v.last.pending).toBe("name");
    await v.say("Sophie Martin");
    await v.say("sophie.martin@example.com");
    expect(v.last.pending).toBe("consent");
    expect(v.last.ui[0].type).toBe("consent_form");
    expect(v.last.lead.captured).toBe(false);
    await v.consent(true, false);
    expect(v.last.lead.captured).toBe(true);
    const st = await v.status();
    expect(st.lead.syncStatus).toBe("synced");
    const lead = (await service().query<any>(`SELECT * FROM leads WHERE conversation_id=$1`, [v.conversationId])).rows[0];
    expect(lead).toMatchObject({ tenant_id: t.tenantId, qualification_status: "qualified", normalized_email: "sophie.martin@example.com", sync_status: "synced" });
    expect(lead.crm_contact_id).toMatch(/^mock_/);
    const rec = [...env.store.rows.values()].find((r) => r.id === lead.crm_contact_id)!;
    expect(rec.data).toMatchObject({ city: "Laval", property_type: "condo", budget: 450000, timeline: "0-3m", source: "Utilmo AI", source_url: "http://localhost:3000/proprietes" });
    expect(rec.data.source_url).not.toMatch(/token|utm/);
    expect(rec.tags).toEqual(expect.arrayContaining(["utilmo-ai:buyer", "utilmo-ai:qualified"]));
    expect(rec.workflows).toEqual(["utilmo-ai-new-lead"]);
  });

  it("C08 name + valid phone + permission saves a partial lead with missing project fields", async () => {
    const t = await tenant();
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Je veux parler au courtier");
    await v.say("Marc Gagnon");
    await v.say("514 555-0199");
    await v.consent(true, false);
    const lead = (await service().query<any>(`SELECT * FROM leads WHERE conversation_id=$1`, [v.conversationId])).rows[0];
    expect(lead).toMatchObject({ normalized_phone: "+15145550199", qualification_status: "qualified", priority: true });
    expect(lead.intents).toEqual(["handover"]);
  });

  it("C09 no contact permission: no lead, no outbox, no CRM call", async () => {
    const t = await tenant();
    const before = env.store.rows.size;
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Je veux parler au courtier"); await v.say("Marc Gagnon"); await v.say("marc@example.com");
    await v.consent(false, true);
    expect(await leadCount(t.tenantId)).toBe(0);
    expect(env.store.rows.size).toBe(before);
    const c = (await service().query<any>(`SELECT purpose, granted FROM consents WHERE conversation_id=$1 ORDER BY purpose`, [v.conversationId])).rows;
    expect(c).toEqual([{ purpose: "inquiry", granted: false }, { purpose: "marketing", granted: false }]);
    expect(v.last.reply).toMatch(/ne seront pas transmises/);
  });

  it("C10 marketing declined: inquiry contact allowed; CRM receives marketing=false", async () => {
    const t = await tenant();
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Je veux parler au courtier"); await v.say("Lina Roy"); await v.say("lina@example.com");
    await v.consent(true, false);
    const lead = (await service().query<any>(`SELECT crm_contact_id FROM leads WHERE conversation_id=$1`, [v.conversationId])).rows[0];
    const rec = env.store.rows.get(lead.crm_contact_id)!;
    expect(rec.data.consent).toMatchObject({ inquiry: true, marketing: false, noticeVersion: "v1" });
  });

  it("C04 + R07: later project details update the same lead (revision), no second welcome automation", async () => {
    const t = await tenant();
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Je veux acheter un condo à Laval mais je dois vendre ma maison avant.");
    await v.say("Paul Roy"); // contact phase is not reached yet: questions continue
    let guard = 0;
    while (v.last.pending !== "name" && guard++ < 6) await v.act({ type: "skip" });
    await v.say("Paul Roy"); await v.say("paul@example.com"); await v.consent(true, true);
    await v.say("En fait mon budget est 520 000 $");
    const leads = (await service().query<any>(`SELECT * FROM leads WHERE tenant_id=$1`, [t.tenantId])).rows;
    expect(leads).toHaveLength(1);
    expect(leads[0].intents).toEqual(expect.arrayContaining(["buyer", "seller"]));
    expect(leads[0].revision).toBe(2);
    expect(leads[0].project_json.budget).toBe(520000);
    const rec = env.store.rows.get(leads[0].crm_contact_id)!;
    expect(rec.workflows).toHaveLength(1);
    expect(rec.data.budget).toBe(520000);
  });

  it("R05 duplicate message (same clientMessageId) is idempotent", async () => {
    const t = await tenant();
    const v = new Visitor(t.publicId, env.bg); await v.start();
    const a = await v.say("Condo à Laval, 450 000 $", "dup-message-0001");
    const b = await v.say("Condo à Laval, 450 000 $", "dup-message-0001");
    expect(b).toEqual(a);
    const msgs = (await service().query<any>(`SELECT count(*) n FROM messages WHERE conversation_id=$1 AND role='visitor'`, [v.conversationId])).rows[0];
    expect(Number(msgs.n)).toBe(1);
  });

  it("C12 model timeout or malformed output: deterministic FR/EN fallback, no data loss", async () => {
    const t = await tenant({ aiMode: "smart" });
    for (const failing of [
      { name: "timeout", complete: async () => { throw new ModelError("timeout", "t"); } },
      { name: "malformed", complete: async () => ({ raw: "{not json", tokensIn: 5, tokensOut: 5, model: "x" }) },
    ] as ModelProvider[]) {
      setModelOverride(failing);
      const v = new Visitor(t.publicId, env.bg); await v.start();
      await v.say("Condo à Laval, 450 000 $, dans 3 mois");
      expect(v.last.reply).toMatch(/quel est votre nom/i);
      const conv = (await service().query<any>(`SELECT collected_fields_json FROM conversations WHERE id=$1`, [v.conversationId])).rows[0];
      expect(conv.collected_fields_json.fields.budget.value).toBe(450000);
    }
    setModelOverride(null);
  });

  it("guided mode (default) never calls the model, even when one is configured", async () => {
    const t = await tenant();
    let calls = 0;
    setModelOverride({ name: "fake", complete: async () => { calls++; throw new Error("should not be called"); } });
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Quel est le meilleur quartier pour investir ?");
    expect(calls).toBe(0);
    expect(v.last.reply).toMatch(/dépend surtout de vos critères/);
    setModelOverride(null);
  });

  it("model reply is used only when it passes validation and guards", async () => {
    const t = await tenant({ aiMode: "smart" });
    const good: ModelProvider = { name: "fake", complete: async () => ({ raw: JSON.stringify({ reply: "Excellent choix, Laval est bien desservie. Pour que le courtier puisse faire le suivi, quel est votre nom ?", language: "fr", intents: ["buyer"], extracted_fields: [], faq_ids: [], handover_reason: null }), tokensIn: 100, tokensOut: 30, model: "fake-1" }) };
    setModelOverride(good);
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("Condo à Laval, 450 000 $, dans 3 mois");
    expect(v.last.reply).toMatch(/^Excellent choix/);
    const bad: ModelProvider = { name: "fake", complete: async () => ({ raw: JSON.stringify({ reply: "Votre visite est confirmée et votre maison vaut 600 000 $.", language: "fr", intents: [], extracted_fields: [], faq_ids: [], handover_reason: null }), tokensIn: 1, tokensOut: 1, model: "fake-1" }) };
    setModelOverride(bad);
    await v.say("Mon budget est souple");
    expect(v.last.reply).not.toMatch(/confirmée|600 000/);
    setModelOverride(null);
  });

  it("S03 XSS payloads are stored and returned as inert text (never interpreted server-side)", async () => {
    const t = await tenant();
    const v = new Visitor(t.publicId, env.bg); await v.start();
    await v.say("<img src=x onerror=alert(1)> Je veux parler au courtier");
    await v.say("<script>alert(1)</script>");
    expect(v.last.pending).toBe("name"); // a script tag is not accepted as a name
    expect(JSON.stringify(v.last)).not.toMatch(/<script>/);
  });
});

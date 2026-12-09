import { afterEach, describe, expect, it } from "vitest";
import { buildWebhookForm, parseWebhookToken, setUtilmoFetch, UtilmoCrmAdapter } from "../../src/crm/utilmo";
import type { CrmContactInput } from "../../src/crm/types";

const T = "ndP0mVbBTestTok3n";
const input = (over: Partial<CrmContactInput> = {}): CrmContactInput => ({
  name: "Marc Gagnon Tremblay", email: "marc@example.com", phone: "+15145550123", language: "fr", tags: ["utilmo-ai:seller", "utilmo-ai:qualified"],
  customFields: { city: "Laval" }, note: "Vendre · Propriété à vendre : 1000 rue Sherbrooke Ouest, Montréal H3A3G4 (app. 402)", source: "Utilmo AI", sourceUrl: "https://courtier.example/vendre",
  consent: { inquiry: true, marketing: false, noticeVersion: "v1", recordedAt: "2026-12-09T15:00:00.000Z" }, intents: ["seller"],
  project: { sell_location: "1000 rue Sherbrooke Ouest, Montréal H3A3G4 (app. 402)", timeline: "0-3m" }, firstDelivery: true, ...over,
});
afterEach(() => setUtilmoFetch(null));

describe("Utilmo webhook (documented fields only)", () => {
  it("accepts the copied webhook URL or token; refuses any other host", () => {
    expect(parseWebhookToken(`https://app.utilmo.com/webhook/${T}`)).toBe(T);
    expect(parseWebhookToken(T)).toBe(T);
    expect(parseWebhookToken(`https://evil.example/webhook/${T}`)).toBeNull();
    expect(parseWebhookToken(`http://app.utilmo.com/webhook/${T}`)).toBeNull();
    expect(parseWebhookToken("https://app.utilmo.com/api-tokens.php")).toBeNull();
  });

  it("maps the lead to the documented parameters", () => {
    const f = buildWebhookForm(input(), "lead-1:1", { actionPlan: "123,456", funnelId: "77", smsFunnelId: "88", types: { seller: "2" } });
    expect(Object.fromEntries(f)).toMatchObject({
      name: "Marc Gagnon Tremblay", fname: "Marc", lname: "Gagnon Tremblay", email: "marc@example.com", phone: "+15145550123", lang: "f", status: "1",
      source: "Assistant IA", noty: "1", type: "2", tags: "utilmo-ai:seller,utilmo-ai:qualified",
      address: "1000 rue Sherbrooke Ouest, Montréal H3A3G4", apartment: "402", action_plan: "123,456",
    });
    expect(f.get("comment")).toMatch(/Permission d’être contacté : oui \(avis v1, 2026-12-09.*Marketing : non\. Page : https:\/\/courtier\.example\/vendre/);
    expect(f.has("funnel_id")).toBe(false); // campaigns only with marketing permission
    expect(f.has("city")).toBe(false);      // custom-field structure is not documented: not sent
    expect(JSON.parse(f.get("meta")!)).toMatchObject({ idempotency_key: "lead-1:1", project: { timeline: "0-3m" } });
  });

  it("campaigns only with marketing permission; automations only on the first delivery; Centris number → property_mls", () => {
    const yes = buildWebhookForm(input({ consent: { ...input().consent, marketing: true } }), "k", { funnelId: "77", smsFunnelId: "88", actionPlan: "1" });
    expect([yes.get("funnel_id"), yes.get("sms_funnel_id")]).toEqual(["77", "88"]);
    const later = buildWebhookForm(input({ firstDelivery: false, consent: { ...input().consent, marketing: true } }), "k", { funnelId: "77", actionPlan: "1" });
    expect(later.has("funnel_id") || later.has("action_plan")).toBe(false);
    const visit = buildWebhookForm(input({ project: { listing_ref: "centris:12345678" }, language: "en" }), "k", {});
    expect([visit.get("property_mls"), visit.get("lang")]).toEqual(["12345678", "e"]);
  });

  it("parses the documented responses; maps HTTP errors", async () => {
    const reply = (status: number, body: string) => setUtilmoFetch(async () => ({ status, text: async () => body, headers: { get: () => null } }));
    const a = new UtilmoCrmAdapter(T);
    reply(200, "Lead Created: 17380894");
    expect(await a.upsertContact(input(), "k")).toEqual({ ok: true, value: { id: "utilmo:17380894", created: true } });
    reply(200, "Lead already exists: 17305035");
    expect(await a.upsertContact(input(), "k")).toEqual({ ok: true, value: { id: "utilmo:17305035", created: false } });
    reply(200, "Empty Lead"); expect((await a.upsertContact(input(), "k")).ok).toBe(false);
    reply(404, "not found"); expect(await a.upsertContact(input(), "k")).toMatchObject({ category: "auth" });
    reply(503, ""); expect(await a.upsertContact(input(), "k")).toMatchObject({ category: "transient" });
    reply(429, ""); expect(await a.upsertContact(input(), "k")).toMatchObject({ category: "rate_limited" });
  });

  it("connection test sends no lead data (Utilmo answers 'Empty Lead' with the agent id)", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    setUtilmoFetch(async (url, init) => { seen = { url, init }; return { status: 200, text: async () => `array(1) { ["agent"]=> string(17) "${T}" } Empty Lead`, headers: { get: () => null } }; });
    expect(await new UtilmoCrmAdapter(T).testConnection()).toEqual({ ok: true, value: { account: `webhook …${T.slice(-4)}` } });
    expect(seen!.url).toBe(`https://app.utilmo.com/webhook/${T}`);
    expect(seen!.init.method).toBe("GET");
    expect(seen!.init.body).toBeUndefined();
  });
});

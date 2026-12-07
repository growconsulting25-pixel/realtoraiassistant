import { describe, expect, it } from "vitest";
import { sanitizeUrl, summarize, toCrmInput, DEFAULT_MAPPING } from "../../src/crm/mapping";

describe("CRM mapping", () => {
  it("writes a human-readable note in the lead's language; codes stay in custom fields", () => {
    const project = { area: "Laval", property_type: "condo", budget: 450000, timeline: "0-3m" };
    expect(summarize(["buyer"], project, "fr").replace(/\s/g, " ")).toBe("Acheter · Secteur : Laval · Type de propriété : condo · Budget : 450 000 $ · Échéancier : moins de 3 mois");
    expect(summarize(["seller"], { timeline: "asap" }, "en")).toMatch(/^Sell · .*as soon as possible$/);
    const input = toCrmInput({ name: "A B", normalized_email: "a@b.c", normalized_phone: null, preferred_channel: null, language: "fr", intents: ["buyer"], project_json: project, summary: "x", priority: false, qualification_status: "qualified", source_path: "https://x.test/p?token=s#f" } as never,
      { inquiry: true, marketing: false, noticeVersion: "v1", recordedAt: new Date(0).toISOString() }, DEFAULT_MAPPING);
    expect(input.customFields).toMatchObject({ property_type: "condo", timeline: "0-3m" });
    expect(input.sourceUrl).toBe("https://x.test/p");
  });
  it("strips query strings and fragments from URLs", () => {
    expect(sanitizeUrl("https://a.test/x?email=a@b.c#t")).toBe("https://a.test/x");
    expect(sanitizeUrl("javascript:alert(1)")).toBeNull();
  });
});

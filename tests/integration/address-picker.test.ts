import { beforeAll, describe, expect, it } from "vitest";
import { setup, tenant, Visitor, REAL_ADDRESS } from "../helpers/harness";
import { route } from "../../src/server/router";
import { service } from "../../src/server/db";

let env: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { env = await setup(); });
const q = async (sql: string, p: unknown[] = []) => (await service().query<any>(sql, p)).rows;

describe("address picker (Adresses Québec)", () => {
  it("suggests civic addresses, stores only a server-verified address, and marks the lead verified", async () => {
    const t = await tenant({ status: "active" });
    const v = new Visitor(t.publicId, env.bg);
    await v.start();
    await v.act({ type: "select_intent", intent: "valuation" });
    expect(v.last.pending).toBe("sell_location");
    expect(v.last.ui[0]).toMatchObject({ type: "address_picker", field: "sell_location", source: "Adresses Québec" });

    const sug = await (await route(new Request(`http://localhost:8888/api/chat/${v.conversationId}/address?q=1000%20sherbrooke`, { headers: { authorization: `Bearer ${v.token}` } }), { ip: "10.8.8.8" })).json();
    expect(sug.suggestions).toEqual([REAL_ADDRESS]);
    expect((await route(new Request(`http://localhost:8888/api/chat/${v.conversationId}/address?q=abc`))).status).toBe(401); // token required

    // A forged label with an invalid key is refused; a plain string is refused too.
    await v.act({ type: "answer", field: "sell_location", value: { text: "1 rue Fausse, Montréal", key: "forged-key-123" } });
    expect(v.last.reply).toMatch(/pas pu confirmer/);
    await v.act({ type: "answer", field: "sell_location", value: "1 rue Fausse" });
    expect(v.last.pending).toBe("sell_location");

    await v.act({ type: "answer", field: "sell_location", value: { ...REAL_ADDRESS, unit: "402" } });
    expect(v.last.pending).toBe("occupancy");
    await v.act({ type: "answer", field: "occupancy", value: "owner" });
    expect(v.last.pending).toBe("name");
    await v.say("Marc Gagnon"); await v.say("marc@example.com"); await v.consent(true, false);
    const [lead] = await q(`SELECT project_json, summary FROM leads WHERE conversation_id=$1`, [v.conversationId]);
    expect(lead.project_json).toMatchObject({ sell_location: "1000 rue Sherbrooke Ouest, Montréal H3A3G4 (app. 402)", sell_location_verified: "adresses-quebec" });
    expect(lead.summary).toContain("adresse vérifiée — Adresses Québec");
    const [crm] = [...env.store.rows.values()].filter((r: any) => r.email === "marc@example.com");
    expect(JSON.stringify(crm)).not.toContain("_verified"); // internal marker is not a CRM field
  });

  it("a typed address is still accepted but not marked verified", async () => {
    const t = await tenant({ status: "active" });
    const v = new Visitor(t.publicId, env.bg);
    await v.start(); await v.act({ type: "select_intent", intent: "valuation" });
    await v.say("123 rue Principale, Laval");
    const [c] = await q(`SELECT collected_fields_json FROM conversations WHERE id=$1`, [v.conversationId]);
    expect(c.collected_fields_json.fields.sell_location).toMatchObject({ status: "provided" });
    expect(c.collected_fields_json.fields.sell_location.verified).toBeUndefined();
  });
});

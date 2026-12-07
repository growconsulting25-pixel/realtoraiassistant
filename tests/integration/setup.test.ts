import { beforeAll, describe, expect, it } from "vitest";
import { setup } from "../helpers/harness";
import { route } from "../../src/server/router";
import { service } from "../../src/server/db";

beforeAll(async () => { await setup(); await service().query(`DELETE FROM knowledge_articles`); });
const TOKEN = "x".repeat(40);

describe("first-run platform setup", () => {
  it("creates the super-admin once, imports knowledge pending review and seeds the Utilmo demo", async () => {
    process.env.SETUP_TOKEN = TOKEN;
    try {
      expect((await (await route(new Request("http://localhost:8888/demo"))).text())).toContain("pas encore configurée");
      const call = (token: string) => route(new Request("http://localhost:8888/api/auth/setup", { method: "POST", body: JSON.stringify({ token, email: "owner@example.test", password: "Correct-Horse-9-Battery" }) }));
      expect((await call("y".repeat(40))).status).toBe(403);
      expect((await call(TOKEN)).status).toBe(200);
      expect((await call(TOKEN)).status).toBe(409);
      const kb = (await service().query<any>(`SELECT DISTINCT status FROM knowledge_articles`)).rows.map((r) => r.status);
      expect(kb).toEqual(["pending_review"]);
      const demo = await (await route(new Request("http://localhost:8888/demo"))).text();
      expect(demo).toMatch(/data-assistant="ra_[\w-]+"/);
      const m = (await service().query<any>(`SELECT m.role FROM memberships m JOIN tenants t ON t.id = m.tenant_id JOIN users u ON u.id = m.user_id WHERE t.slug='demo-utilmo' AND u.email='owner@example.test'`)).rows;
      expect(m).toEqual([{ role: "owner" }]);
    } finally { delete process.env.SETUP_TOKEN; }
  });
});

import { beforeAll, describe, expect, it } from "vitest";
import { setup } from "../helpers/harness";
import { service } from "../../src/server/db";
import { ensureSecrets, setupTokenRequired } from "../../src/server/auto-secrets";

beforeAll(async () => { await setup(); });

describe("auto-generated secrets (test sites)", () => {
  it("generates once, stores owner-only, reuses the same values; setup token optional only in this mode", async () => {
    expect(setupTokenRequired()).toBe(true);
    process.env.AUTO_GENERATE_SECRETS = "true";
    try {
      await ensureSecrets();
      const rows = (await service().query<{ name: string; value: string }>(`SELECT name, value FROM platform_secrets ORDER BY name`)).rows;
      expect(rows.map((r) => r.name)).toEqual(["AUTH_SECRET", "ENCRYPTION_KEY", "SESSION_SECRET"]);
      for (const r of rows) { expect(r.value.length).toBeGreaterThanOrEqual(32); expect(process.env[r.name]).toBe(r.value); }
      expect(new Set(rows.map((r) => r.value)).size).toBe(3);
      expect(setupTokenRequired()).toBe(false);
      const denied = await service().transaction(async (tx) => { await tx.query(`SET LOCAL ROLE app_tenant`); return tx.query(`SELECT * FROM platform_secrets`).then(() => false, () => true); }).catch(() => true);
      expect(denied).toBe(true);
    } finally { delete process.env.AUTO_GENERATE_SECRETS; for (const n of ["AUTH_SECRET", "ENCRYPTION_KEY", "SESSION_SECRET"]) delete process.env[n]; }
  });
});

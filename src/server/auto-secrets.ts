import { randomBytes } from "node:crypto";
import { service } from "./db";
import { env } from "./env";

const NAMES = ["SESSION_SECRET", "AUTH_SECRET", "ENCRYPTION_KEY"] as const;
let loaded: Promise<void> | null = null;

/**
 * Test/staging sites only (AUTO_GENERATE_SECRETS=true): when a secret is not configured in the environment, generate it
 * once, store it in the database (owner-only table) and reuse it on every instance. Production should set real env
 * variables instead: keeping the encryption key next to the data it protects is weaker than an env secret.
 */
export function ensureSecrets(): Promise<void> {
  if (env("AUTO_GENERATE_SECRETS") !== "true") return Promise.resolve();
  loaded ??= (async () => {
    for (const n of NAMES) {
      if ((env(n) ?? "").length >= 32) continue;
      await service().query(`INSERT INTO platform_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING`, [n, randomBytes(36).toString("base64url")]);
      const r = await service().query<{ value: string }>(`SELECT value FROM platform_secrets WHERE name = $1`, [n]);
      process.env[n] = r.rows[0].value;
    }
  })().catch((e) => { loaded = null; throw e; });
  return loaded;
}

/** Without a configured SETUP_TOKEN on an auto-secret site, the first account can be created without a token. */
export const setupTokenRequired = () => !(env("AUTO_GENERATE_SECRETS") === "true" && !env("SETUP_TOKEN"));

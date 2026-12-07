/** Environment access that works in Netlify Functions, the local dev server and tests (adapted from production). */
export function env(name: string): string | undefined {
  const n = (globalThis as { Netlify?: { env?: { get(k: string): string | undefined } } }).Netlify;
  try { const v = n?.env?.get(name); if (v !== undefined && v !== "") return v; } catch { /* not in Netlify runtime */ }
  const v = process.env[name];
  return v === "" ? undefined : v;
}

export function isDevMode(): boolean {
  return env("APP_DEV") === "1" || env("NETLIFY_DEV") === "true" || process.env.VITEST === "true";
}

const DEV_SECRETS: Record<string, string> = {
  SESSION_SECRET: "dev-session-secret-not-for-production-0123456789",
  AUTH_SECRET: "dev-auth-secret-not-for-production-0123456789",
  ENCRYPTION_KEY: "dev-encryption-key-not-for-production-0123456789",
  SETUP_TOKEN: "dev-setup-token-0123456789",
};
export type SecretName = "SESSION_SECRET" | "AUTH_SECRET" | "ENCRYPTION_KEY" | "SETUP_TOKEN";

/** Secrets are mandatory outside dev/test; placeholders exist only for local development. */
export function secret(name: SecretName): string {
  const v = env(name);
  if (v && v.length >= 32) return v;
  if (isDevMode()) return DEV_SECRETS[name];
  throw Object.assign(new Error(`Secret ${name} is not configured (min. 32 characters).`), { code: "secret_missing" });
}

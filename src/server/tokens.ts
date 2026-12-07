import { hmac, safeEqual } from "./crypto";
import { secret } from "./env";

/** Short-lived, scoped conversation token: binds tenant + assistant + conversation. Opaque to the host page. */
export interface SessionClaims { t: string; a: string; c: string; exp: number }
export const SESSION_TTL_MS = 2 * 3600_000;

export function signSession(c: SessionClaims): string {
  const body = Buffer.from(JSON.stringify(c)).toString("base64url");
  return `${body}.${hmac(secret("SESSION_SECRET"), "conv:" + body)}`;
}
export function verifySession(token: string | null | undefined, now = Date.now()): SessionClaims | null {
  if (!token || token.length > 500) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(sig, hmac(secret("SESSION_SECRET"), "conv:" + body))) return null;
  try { const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionClaims; return c.exp > now ? c : null; } catch { return null; }
}

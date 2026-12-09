/** Dashboard authentication (adapted from production admin auth): scrypt, HMAC cookie, CSRF header, lockout, memberships. */
import { hashPassword, hmac, safeEqual, verifyPassword } from "./crypto";
import { isUuid, one, service } from "./db";
import { isDevMode, secret } from "./env";
import { HttpError } from "./http";

export type Role = "owner" | "admin" | "agent" | "viewer";
const RANK: Record<Role, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 };
const COOKIE = "rai_session";
const TTL = 12 * 3600_000;

export interface UserSession { uid: string; exp: number }
export interface TenantAccess { userId: string; tenantId: string; role: Role; superAdmin: boolean; support: boolean }

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) { const [k, ...v] = part.trim().split("="); if (k === name) return decodeURIComponent(v.join("=")); }
  return null;
}
export function sessionCookie(token: string, maxAgeSec = TTL / 1000) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${isDevMode() ? "" : "; Secure"}`;
}
export const signUserSession = (uid: string) => sign({ uid, exp: Date.now() + TTL });
function sign(s: UserSession) { const b = Buffer.from(JSON.stringify(s)).toString("base64url"); return `${b}.${hmac(secret("AUTH_SECRET"), "user:" + b)}`; }

export async function requireUser(req: Request): Promise<{ id: string; email: string; name: string | null; isSuperAdmin: boolean; uiLanguage: string }> {
  const tok = readCookie(req, COOKIE);
  if (!tok) throw new HttpError(401, "unauthenticated");
  const [b, sig] = tok.split(".");
  if (!b || !sig || !safeEqual(sig, hmac(secret("AUTH_SECRET"), "user:" + b))) throw new HttpError(401, "unauthenticated");
  let s: UserSession; try { s = JSON.parse(Buffer.from(b, "base64url").toString()); } catch { throw new HttpError(401, "unauthenticated"); }
  if (Date.now() > s.exp) throw new HttpError(401, "session_expired");
  // CSRF: state-changing requests must carry a custom header (not sendable cross-site without CORS preflight).
  if (req.method !== "GET" && req.headers.get("x-requested-with") !== "realtor-dashboard") throw new HttpError(403, "csrf_check_failed");
  const u = await one<{ id: string; email: string; name: string | null; is_super_admin: boolean; active: boolean; ui_language: string }>(service(), `SELECT id, email, name, is_super_admin, active, ui_language FROM users WHERE id = $1`, [s.uid]);
  if (!u || !u.active) throw new HttpError(401, "unauthenticated");
  return { id: u.id, email: u.email, name: u.name, isSuperAdmin: u.is_super_admin, uiLanguage: u.ui_language };
}

/**
 * Tenant access is resolved from the membership table, never trusted from the request: the tenant id
 * the client sends is only a selector. Managed service: Utilmo staff (super-admins) set up and manage every
 * realtor account themselves, with owner rights; each change they make is written to that realtor's audit log.
 */
export const ROLE_RANK = RANK;
export async function requireTenant(req: Request, minRole: Role = "viewer"): Promise<TenantAccess> {
  const u = await requireUser(req);
  const tenantId = req.headers.get("x-tenant-id") ?? new URL(req.url).searchParams.get("tenant");
  if (!isUuid(tenantId)) throw new HttpError(400, "tenant_required");
  const m = await one<{ role: Role }>(service(), `SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2`, [tenantId, u.id]);
  if (m) {
    if (RANK[m.role] < RANK[minRole]) throw new HttpError(403, "forbidden");
    return { userId: u.id, tenantId, role: m.role, superAdmin: u.isSuperAdmin, support: false };
  }
  if (u.isSuperAdmin) {
    if (!(await one(service(), `SELECT 1 FROM tenants WHERE id = $1`, [tenantId]))) throw new HttpError(404, "not_found");
    return { userId: u.id, tenantId, role: "owner", superAdmin: true, support: true };
  }
  throw new HttpError(403, "forbidden");
}

export async function requireSuperAdmin(req: Request) {
  const u = await requireUser(req);
  if (!u.isSuperAdmin) throw new HttpError(403, "forbidden");
  return u;
}

export async function login(email: string, password: string): Promise<string> {
  const u = await one<{ id: string; password_hash: string; active: boolean; locked_until: string | null }>(service(), `SELECT id, password_hash, active, locked_until FROM users WHERE email = lower($1)`, [email.trim()]);
  if (!u || !u.active) { await hashPassword("timing-equaliser"); throw new HttpError(401, "invalid_credentials", "Invalid e-mail or password."); }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(423, "account_locked", "Too many attempts. Try again in 15 minutes.");
  if (!(await verifyPassword(password, u.password_hash))) {
    await service().query(`UPDATE users SET failed_logins = failed_logins + 1, locked_until = CASE WHEN failed_logins + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END WHERE id = $1`, [u.id]);
    throw new HttpError(401, "invalid_credentials", "Invalid e-mail or password.");
  }
  await service().query(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`, [u.id]);
  return sign({ uid: u.id, exp: Date.now() + TTL });
}

export function validatePassword(pw: string): string | null {
  if (pw.length < 12) return "Password must be at least 12 characters.";
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return "Password must include upper and lower case letters and a digit.";
  return null;
}

export const setupTokenMatches = (t: string) => safeEqual(hmac("setup", t), hmac("setup", secret("SETUP_TOKEN")));

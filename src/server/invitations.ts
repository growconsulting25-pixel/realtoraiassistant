/**
 * Invitation and password-reset links (no e-mail service needed: Utilmo staff or the broker copies the link and sends it).
 * Tokens are random, single-use, time-limited, and stored only as a SHA-256 hash.
 */
import { z } from "zod";
import { audit } from "./audit";
import { hashPassword, randomToken, sha256, verifyPassword } from "./crypto";
import { one, service, withTenant } from "./db";
import { HttpError, json, readJson } from "./http";
import { sessionCookie, signUserSession, validatePassword, type Role } from "./auth";

const TTL = { invite: 7 * 86400_000, reset: 24 * 3600_000 };

/** Ensures a user row exists for an invited e-mail (no usable password until the link is accepted). */
export async function ensureInvitedUser(email: string, name?: string | null): Promise<{ id: string; created: boolean }> {
  const e = email.trim().toLowerCase();
  const found = await one<{ id: string }>(service(), `SELECT id FROM users WHERE email = $1`, [e]);
  if (found) return { id: found.id, created: false };
  const u = await one<{ id: string }>(service(), `INSERT INTO users (email, name, password_hash, password_set) VALUES ($1,$2,$3,false) RETURNING id`,
    [e, name ?? null, await hashPassword(randomToken(32))]);
  return { id: u!.id, created: true };
}

export async function createLink(o: { purpose: "invite" | "reset"; email: string; tenantId?: string | null; role?: Role | null; createdBy: string | null; origin: string }): Promise<{ url: string; expiresAt: string }> {
  const token = randomToken(32);
  const expires = new Date(Date.now() + TTL[o.purpose]);
  // A new link replaces any unused link of the same kind for the same person and account.
  await service().query(`UPDATE invitations SET used_at = now() WHERE used_at IS NULL AND purpose = $1 AND email = lower($2) AND tenant_id IS NOT DISTINCT FROM $3`, [o.purpose, o.email, o.tenantId ?? null]);
  await service().query(`INSERT INTO invitations (token_hash, purpose, email, tenant_id, role, created_by, expires_at) VALUES ($1,$2,lower($3),$4,$5,$6,$7)`,
    [sha256(token), o.purpose, o.email, o.tenantId ?? null, o.role ?? null, o.createdBy, expires]);
  return { url: `${o.origin}/app/#/invite/${token}`, expiresAt: expires.toISOString() };
}

interface Inv { id: string; purpose: "invite" | "reset"; email: string; tenant_id: string | null; role: Role | null; expires_at: string; used_at: string | null }
async function find(token: string): Promise<Inv> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new HttpError(404, "invalid_link");
  const inv = await one<Inv>(service(), `SELECT id, purpose, email, tenant_id, role, expires_at, used_at FROM invitations WHERE token_hash = $1`, [sha256(token)]);
  if (!inv || inv.used_at) throw new HttpError(404, "invalid_link", "This link was already used or replaced.");
  if (new Date(inv.expires_at) < new Date()) throw new HttpError(410, "link_expired", "This link has expired. Ask for a new one.");
  return inv;
}

/** GET /api/auth/invite/:token — what the link is for (no secrets). */
export async function describeLink(token: string): Promise<Response> {
  const inv = await find(token);
  const user = await one<{ password_set: boolean }>(service(), `SELECT password_set FROM users WHERE email = $1`, [inv.email]);
  const tenant = inv.tenant_id ? await one<{ name: string }>(service(), `SELECT name FROM tenants WHERE id = $1`, [inv.tenant_id]) : null;
  return json({ purpose: inv.purpose, email: inv.email, tenantName: tenant?.name ?? null, role: inv.role, needsNewPassword: inv.purpose === "reset" || !user?.password_set });
}

/** POST /api/auth/invite/:token — set a password (new account / reset) or confirm with the existing one, then sign in. */
export async function acceptLink(req: Request, token: string): Promise<Response> {
  const b = z.object({ password: z.string().max(200), name: z.string().max(100).optional() }).parse(await readJson(req));
  const inv = await find(token);
  const u = await one<{ id: string; password_hash: string; password_set: boolean; active: boolean }>(service(), `SELECT id, password_hash, password_set, active FROM users WHERE email = $1`, [inv.email]);
  if (!u || !u.active) throw new HttpError(404, "invalid_link");
  const setting = inv.purpose === "reset" || !u.password_set;
  if (setting) {
    const err = validatePassword(b.password); if (err) throw new HttpError(400, "weak_password", err);
  } else if (!(await verifyPassword(b.password, u.password_hash))) {
    throw new HttpError(401, "invalid_credentials", "Invalid password."); // existing account joining another team: prove it is theirs
  }
  // Mark used first (single use even if two requests race).
  const claimed = await service().query(`UPDATE invitations SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id`, [inv.id]);
  if (!claimed.rows.length) throw new HttpError(404, "invalid_link");
  if (setting) await service().query(`UPDATE users SET password_hash = $2, password_set = true, failed_logins = 0, locked_until = NULL, name = coalesce($3, name) WHERE id = $1`, [u.id, await hashPassword(b.password), b.name ?? null]);
  if (inv.purpose === "invite" && inv.tenant_id && inv.role) {
    await withTenant(inv.tenant_id, async (tx) => {
      await tx.query(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = excluded.role`, [inv.tenant_id, u.id, inv.role]);
      await audit(tx, inv.tenant_id!, u.id, "team.invite_accepted", "user", u.id, { role: inv.role });
    });
  } else await audit(service(), inv.tenant_id, u.id, "user.password_reset", "user", u.id);
  await service().query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [u.id]);
  return json({ ok: true, tenantId: inv.tenant_id }, { headers: { "set-cookie": sessionCookie(signUserSession(u.id)) } });
}

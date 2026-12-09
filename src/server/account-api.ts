/** /api/auth/* and /api/me */
import { z } from "zod";
import { hashPassword } from "./crypto";
import { many, one, service } from "./db";
import { HttpError, json, readJson } from "./http";
import { login, requireUser, sessionCookie, setupTokenMatches, validatePassword } from "./auth";
import { rateLimit } from "./ratelimit";
import { initialPlatformSetup } from "./provision";
import { setupTokenRequired } from "./auto-secrets";
import { acceptLink, describeLink } from "./invitations";
import { env } from "./env";
import { ipHash } from "./crypto";

export async function handleAuth(req: Request, sub: string, ctx: { ip?: string }): Promise<Response> {
  if (req.method === "POST" && sub === "/login") {
    if (!(await rateLimit(`login:${ipHash(ctx.ip)}`, 10, 300))) throw new HttpError(429, "rate_limited");
    const b = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(await readJson(req));
    return json({ ok: true }, { headers: { "set-cookie": sessionCookie(await login(b.email, b.password)) } });
  }
  if (req.method === "POST" && sub === "/logout") return json({ ok: true }, { headers: { "set-cookie": sessionCookie("", 0) } });
  if (req.method === "GET" && sub === "/setup-status") return json({ needsSetup: !(await one(service(), `SELECT 1 FROM users LIMIT 1`)), needsToken: setupTokenRequired() });
  if (req.method === "POST" && sub === "/setup") {
    // One-time creation of the first platform super-admin, gated by SETUP_TOKEN.
    const b = z.object({ token: z.string().max(200).default(""), email: z.string().email().max(200), password: z.string().max(200), name: z.string().max(100).optional() }).parse(await readJson(req));
    if (await one(service(), `SELECT 1 FROM users LIMIT 1`)) throw new HttpError(409, "already_setup");
    if (setupTokenRequired() && !setupTokenMatches(b.token)) throw new HttpError(403, "invalid_setup_token");
    const err = validatePassword(b.password); if (err) throw new HttpError(400, "weak_password", err);
    const u = await one<{ id: string }>(service(), `INSERT INTO users (email, name, password_hash, is_super_admin) VALUES (lower($1),$2,$3,true) RETURNING id`, [b.email, b.name ?? null, await hashPassword(b.password)]);
    await initialPlatformSetup(u!.id, new URL(req.url).origin, { knowledgeAsTestFixture: env("KNOWLEDGE_AS_TEST_FIXTURE") === "true" });
    return json({ ok: true });
  }
  let m: RegExpMatchArray | null;
  if ((m = sub.match(/^\/invite\/([A-Za-z0-9_-]{20,100})$/))) {
    if (!(await rateLimit(`invite:${ipHash(ctx.ip)}`, 20, 300))) throw new HttpError(429, "rate_limited");
    if (req.method === "GET") return describeLink(m[1]);
    if (req.method === "POST") return acceptLink(req, m[1]);
  }
  throw new HttpError(404, "not_found");
}

export async function handleMe(req: Request): Promise<Response> {
  const u = await requireUser(req);
  if (req.method === "PATCH") {
    const b = z.object({ ui_language: z.enum(["fr", "en"]).optional(), name: z.string().max(100).optional() }).strict().parse(await readJson(req));
    await service().query(`UPDATE users SET ui_language = coalesce($2, ui_language), name = coalesce($3, name) WHERE id = $1`, [u.id, b.ui_language ?? null, b.name ?? null]);
    return json({ ok: true });
  }
  const tenants = await many(service(), `SELECT t.id, t.name, t.is_demo, m.role FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = $1 ORDER BY t.name`, [u.id]);
  const managed = u.isSuperAdmin ? await many(service(), `SELECT t.id, t.name, t.is_demo, t.status, 'owner' AS role FROM tenants t
    WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = t.id AND m.user_id = $1) ORDER BY t.is_demo DESC, t.name`, [u.id]) : [];
  return json({ user: u, tenants, managedTenants: managed });
}

/** Super-admin API (spec §9). Platform scope; personal data is never returned here (only ids, codes and aggregates). */
import { z } from "zod";
import { audit } from "./audit";
import { requireSuperAdmin } from "./auth";
import { isUuid, many, one, service } from "./db";
import { HttpError, json, readJson } from "./http";
import { createTenant } from "./provision";
import { invalidateAssistants } from "./assistants";
import { validatePassword } from "./auth";
import { createLink, ensureInvitedUser } from "./invitations";

export async function handleAdmin(req: Request, sub: string): Promise<Response> {
  const admin = await requireSuperAdmin(req);
  const db = service();
  const M = req.method;
  let m: RegExpMatchArray | null;

  if (M === "GET" && sub === "/tenants") return json({ items: await many(db, `SELECT t.id, t.name, t.slug, t.status, t.is_demo, t.created_at, s.plan, s.status AS subscription_status, s.conversation_allowance,
      (SELECT count(*)::int FROM usage_events u WHERE u.tenant_id = t.id AND u.event_type='conversation_counted' AND u.occurred_at >= date_trunc('month', now())) AS conversations_this_month,
      (SELECT count(*)::int FROM leads l WHERE l.tenant_id = t.id) AS leads,
      (SELECT count(*)::int FROM outbox o WHERE o.tenant_id = t.id AND o.status IN ('failed','dead','manual_review')) AS crm_errors,
      a.status AS assistant_status, a.public_id
    FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id LEFT JOIN assistants a ON a.tenant_id = t.id ORDER BY t.created_at DESC`) });

  if (M === "POST" && sub === "/tenants") {
    const b = z.object({ name: z.string().min(2).max(200), slug: z.string().regex(/^[a-z0-9-]{2,60}$/), locale: z.enum(["fr", "en"]).default("fr"),
      owner: z.object({ email: z.string().email().max(200), password: z.string().max(200).optional(), name: z.string().max(100).optional() }).optional(),
      broker: z.object({ name: z.string().max(120).optional(), agency: z.string().max(120).optional(), areas: z.array(z.string().min(1).max(60)).max(50).optional(),
        publicEmail: z.string().email().max(200).or(z.literal("")).optional(), publicPhone: z.string().max(30).optional(), website: z.string().max(300).regex(/^(https:\/\/[^\s"'<>]+)?$/).optional() }).strict().optional(),
      allowance: z.number().int().min(0).max(1_000_000).optional() }).parse(await readJson(req));
    const broker = b.broker ? { ...b.broker, publicEmail: b.broker.publicEmail || undefined, website: b.broker.website || undefined } : { name: b.name };
    if (await one(db, `SELECT 1 FROM tenants WHERE slug = $1`, [b.slug])) throw new HttpError(409, "slug_taken", "This identifier is already used.");
    if (b.owner?.password) {
      const err = validatePassword(b.owner.password); if (err) throw new HttpError(400, "weak_password", err);
      const r = await createTenant({ name: b.name, slug: b.slug, locale: b.locale, owner: { ...b.owner, password: b.owner.password }, allowance: b.allowance, broker });
      await audit(db, r.tenantId, admin.id, "tenant.created", "tenant", r.tenantId);
      return json(r);
    }
    // Managed service: Utilmo sets everything up; the realtor gets dashboard access only if staff invites them.
    const r = await createTenant({ name: b.name, slug: b.slug, locale: b.locale, allowance: b.allowance, broker });
    if (!b.owner) { await audit(db, r.tenantId, admin.id, "tenant.created", "tenant", r.tenantId, { managed: true }); return json(r); }
    await ensureInvitedUser(b.owner.email, b.owner.name);
    const link = await createLink({ purpose: "invite", email: b.owner.email, tenantId: r.tenantId, role: "owner", createdBy: admin.id, origin: new URL(req.url).origin });
    await audit(db, r.tenantId, admin.id, "tenant.created", "tenant", r.tenantId, { invited: true });
    return json({ ...r, inviteUrl: link.url, inviteExpiresAt: link.expiresAt });
  }
  if (M === "PATCH" && (m = sub.match(/^\/tenants\/([^/]+)$/)) && isUuid(m[1])) {
    const b = z.object({ status: z.enum(["trial", "active", "past_due", "suspended", "cancelled"]).optional(), allowance: z.number().int().min(0).max(1_000_000).optional(), over_quota_mode: z.enum(["deterministic", "pause"]).optional() }).strict().parse(await readJson(req));
    if (b.status) await db.query(`UPDATE tenants SET status=$2 WHERE id=$1`, [m[1], b.status]);
    if (b.allowance !== undefined) await db.query(`UPDATE subscriptions SET conversation_allowance=$2, updated_at=now() WHERE tenant_id=$1`, [m[1], b.allowance]);
    if (b.over_quota_mode) await db.query(`UPDATE subscriptions SET over_quota_mode=$2, updated_at=now() WHERE tenant_id=$1`, [m[1], b.over_quota_mode]);
    await audit(db, m[1], admin.id, "tenant.entitlements_updated", "tenant", m[1], b);
    invalidateAssistants();
    return json({ ok: true });
  }

  // Password reset link for any account (copied and sent by Utilmo staff).
  if (M === "POST" && sub === "/reset-link") {
    const b = z.object({ email: z.string().email().max(200) }).parse(await readJson(req));
    const u = await one<{ id: string }>(db, `SELECT id FROM users WHERE email = lower($1) AND active`, [b.email]);
    if (!u) throw new HttpError(404, "user_not_found", "No account with this e-mail.");
    const link = await createLink({ purpose: "reset", email: b.email, createdBy: admin.id, origin: new URL(req.url).origin });
    await audit(db, null, admin.id, "user.reset_link_created", "user", u.id);
    return json(link);
  }
  // New invitation link for a broker account's owner (e.g. the first one expired).
  if (M === "POST" && (m = sub.match(/^\/tenants\/([^/]+)\/invite$/)) && isUuid(m[1])) {
    const b = z.object({ email: z.string().email().max(200), role: z.enum(["owner", "admin", "agent", "viewer"]).default("owner") }).parse(await readJson(req));
    if (!(await one(db, `SELECT 1 FROM tenants WHERE id = $1`, [m[1]]))) throw new HttpError(404, "not_found");
    await ensureInvitedUser(b.email);
    const link = await createLink({ purpose: "invite", email: b.email, tenantId: m[1], role: b.role, createdBy: admin.id, origin: new URL(req.url).origin });
    await audit(db, m[1], admin.id, "team.invited", "user", null, { role: b.role });
    return json(link);
  }

  // Global knowledge review & publication (U04, U05).
  if (M === "GET" && sub === "/knowledge") return json({ items: await many(db, `SELECT id, paired_key, locale, topic, question, answer, regulated, status, version, reviewer, reviewed_at, review_due_at, source_url, source_verified, updated_at FROM knowledge_articles WHERE tenant_id IS NULL ORDER BY paired_key, locale`) });
  if (M === "PUT" && (m = sub.match(/^\/knowledge\/([\w-]+)$/))) {
    const b = z.object({ locale: z.enum(["fr", "en"]), question: z.string().min(3).max(300), answer: z.string().min(3).max(1200), source_url: z.string().url().max(300).nullable().optional() }).parse(await readJson(req));
    const r = await db.query(`UPDATE knowledge_articles SET question=$3, answer=$4, source_url=coalesce($5, source_url), status='pending_review', version=version+1, updated_at=now() WHERE tenant_id IS NULL AND paired_key=$1 AND locale=$2 RETURNING id`, [m[1], b.locale, b.question, b.answer, b.source_url ?? null]);
    if (!r.rows.length) throw new HttpError(404, "not_found");
    await audit(db, null, admin.id, "global_knowledge.edited", "knowledge", m[1]);
    return json({ ok: true });
  }
  if (M === "POST" && (m = sub.match(/^\/knowledge\/([\w-]+)\/publish$/))) {
    const b = z.object({ reviewer: z.string().min(3).max(120), review_due_at: z.string().datetime(), source_verified: z.boolean() }).parse(await readJson(req));
    if (new Date(b.review_due_at) <= new Date()) throw new HttpError(400, "review_due_in_past");
    const r = await db.query(`UPDATE knowledge_articles SET status='published', reviewer=$2, reviewed_at=now(), review_due_at=$3, source_verified=$4, updated_at=now() WHERE tenant_id IS NULL AND paired_key=$1 RETURNING id`, [m[1], b.reviewer, b.review_due_at, b.source_verified]);
    if (!r.rows.length) throw new HttpError(404, "not_found");
    await audit(db, null, admin.id, "global_knowledge.published", "knowledge", m[1], { reviewer: b.reviewer });
    return json({ ok: true });
  }
  if (M === "POST" && (m = sub.match(/^\/knowledge\/([\w-]+)\/unpublish$/))) {
    await db.query(`UPDATE knowledge_articles SET status='pending_review', updated_at=now() WHERE tenant_id IS NULL AND paired_key=$1`, [m[1]]);
    await audit(db, null, admin.id, "global_knowledge.unpublished", "knowledge", m[1]);
    return json({ ok: true });
  }

  if (M === "GET" && sub === "/crm-errors") return json({ items: await many(db, `SELECT o.id, o.tenant_id, t.name AS tenant, o.lead_id, o.revision, o.status, o.attempts, o.last_error_code, o.updated_at FROM outbox o JOIN tenants t ON t.id = o.tenant_id WHERE o.status IN ('failed','dead','manual_review','retry') ORDER BY o.updated_at DESC LIMIT 500`) });
  if (M === "GET" && sub === "/usage") return json({ items: await many(db, `SELECT t.name, u.tenant_id, date_trunc('month', u.occurred_at) AS month,
      count(*) FILTER (WHERE u.event_type='conversation_counted')::int AS conversations, count(*) FILTER (WHERE u.event_type='model_call')::int AS model_calls,
      count(*) FILTER (WHERE u.event_type='model_fallback')::int AS fallbacks, coalesce(sum(u.tokens_in + u.tokens_out),0)::bigint AS tokens, coalesce(sum(u.estimated_cost_micro_cad),0)::bigint AS cost_micro_cad
    FROM usage_events u JOIN tenants t ON t.id = u.tenant_id GROUP BY 1,2,3 ORDER BY 3 DESC, 1`) });
  if (M === "GET" && sub === "/audit") return json({ items: await many(db, `SELECT tenant_id, actor_id, action, resource_type, resource_id, redacted_metadata, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 500`) });

  // Scoped, time-limited, justified and audited support access to one tenant's data.
  if (M === "POST" && sub === "/support-access") {
    const b = z.object({ tenantId: z.string().uuid(), reason: z.string().min(10).max(500), minutes: z.number().int().min(5).max(120) }).parse(await readJson(req));
    if (!(await one(db, `SELECT 1 FROM tenants WHERE id = $1`, [b.tenantId]))) throw new HttpError(404, "not_found");
    await db.query(`INSERT INTO support_grants (tenant_id, user_id, reason, expires_at) VALUES ($1,$2,$3, now() + make_interval(mins => $4))`, [b.tenantId, admin.id, b.reason, b.minutes]);
    await audit(db, b.tenantId, admin.id, "support.grant", "tenant", b.tenantId, { minutes: b.minutes, reason: b.reason });
    return json({ ok: true });
  }
  throw new HttpError(404, "not_found");
}

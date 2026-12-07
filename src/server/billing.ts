/**
 * Billing webhook (spec §1, §12; test S08). Provider-agnostic entitlements; the verifier below implements the
 * documented Stripe signature scheme (t=…,v1=HMAC-SHA256("t.body")) as the fallback provider. Utilmo billing is
 * preferred if it exists: add its verifier here once documented. No Stripe SDK, account or API call is involved.
 */
import { createHmac } from "node:crypto";
import { z } from "zod";
import { safeEqual } from "./crypto";
import { isUuid, one, service } from "./db";
import { env } from "./env";
import { HttpError, json } from "./http";
import { audit } from "./audit";

export function verifyStripeSignature(body: string, header: string | null, secretValue: string, now = Date.now(), toleranceSec = 300): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t), v1 = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !v1.length || Math.abs(now / 1000 - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secretValue).update(`${t}.${body}`).digest("hex");
  return v1.some((s) => safeEqual(s, expected));
}

const Event = z.object({ id: z.string().max(200), type: z.string().max(100), data: z.object({ object: z.object({
  id: z.string().max(200).optional(), status: z.string().max(50).optional(), current_period_end: z.number().optional(),
  metadata: z.object({ tenant_id: z.string().optional(), plan: z.string().max(50).optional(), allowance: z.string().max(10).optional() }).partial().optional(),
}).passthrough() }) });

const STATUS: Record<string, string> = { active: "active", trialing: "trialing", past_due: "past_due", unpaid: "past_due", canceled: "cancelled", incomplete_expired: "cancelled" };

export async function handleBillingWebhook(req: Request): Promise<Response> {
  if (env("BILLING_PROVIDER") !== "stripe") throw new HttpError(404, "not_found");
  const secretValue = env("BILLING_WEBHOOK_SECRET");
  if (!secretValue) throw new HttpError(503, "billing_not_configured");
  const body = await req.text();
  if (body.length > 256 * 1024) throw new HttpError(413, "payload_too_large");
  if (!verifyStripeSignature(body, req.headers.get("stripe-signature"), secretValue)) throw new HttpError(400, "invalid_signature");
  const ev = Event.parse(JSON.parse(body));
  const fresh = await service().query(`INSERT INTO billing_events (provider_event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING provider_event_id`, [ev.id]);
  if (!fresh.rows.length) return json({ ok: true, duplicate: true }); // replay protection
  const obj = ev.data.object, tenantId = obj.metadata?.tenant_id;
  if (!/^customer\.subscription\.(created|updated|deleted)$/.test(ev.type) || !isUuid(tenantId)) return json({ ok: true, ignored: true });
  if (!(await one(service(), `SELECT 1 FROM tenants WHERE id = $1`, [tenantId]))) return json({ ok: true, ignored: true });
  const status = ev.type.endsWith("deleted") ? "cancelled" : STATUS[obj.status ?? ""] ?? "past_due";
  await service().query(`UPDATE subscriptions SET provider='stripe', provider_ref=$2, status=$3, period_end=$4, plan=coalesce($5, plan), conversation_allowance=coalesce($6, conversation_allowance), updated_at=now() WHERE tenant_id=$1`,
    [tenantId, obj.id ?? null, status, obj.current_period_end ? new Date(obj.current_period_end * 1000) : null, obj.metadata?.plan ?? null, obj.metadata?.allowance ? Number(obj.metadata.allowance) : null]);
  await audit(service(), tenantId, null, "billing.subscription_" + status, "subscription", obj.id ?? null, { event: ev.type });
  return json({ ok: true });
}

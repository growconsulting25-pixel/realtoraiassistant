import { one, type Queryable } from "./db";

/** Entitlement check (spec §12). Counts unique eligible conversations in the current period; tests are excluded. */
export async function quotaState(tx: Queryable): Promise<{ allowance: number; used: number; exhausted: boolean; mode: "deterministic" | "pause"; active: boolean }> {
  const sub = await one<{ conversation_allowance: number; over_quota_mode: "deterministic" | "pause"; status: string; period_end: string | null }>(tx, `SELECT conversation_allowance, over_quota_mode, status, period_end FROM subscriptions`);
  const allowance = sub?.conversation_allowance ?? 0;
  const used = Number((await one<{ n: string }>(tx, `SELECT count(*) AS n FROM usage_events WHERE event_type='conversation_counted' AND occurred_at >= date_trunc('month', now())`))?.n ?? 0);
  const active = !!sub && ["trialing", "active", "past_due"].includes(sub.status);
  return { allowance, used, exhausted: used >= allowance, mode: sub?.over_quota_mode ?? "deterministic", active };
}

export async function countConversation(tx: Queryable, tenantId: string, conversationId: string) {
  await tx.query(`INSERT INTO usage_events (tenant_id, conversation_id, event_type, dedupe_key) VALUES ($1,$2,'conversation_counted',$3) ON CONFLICT (dedupe_key) DO NOTHING`, [tenantId, conversationId, `conv:${conversationId}`]);
}

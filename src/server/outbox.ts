/**
 * Durable CRM outbox worker (spec §7): lease-based claiming, ordered revisions, exponential backoff with jitter,
 * capped attempts with dead-letter, reconciliation after uncertain writes, single welcome automation.
 */
import { DEFAULT_MAPPING, toCrmInput, type CrmMapping, type LeadForCrm } from "../crm/mapping";
import { RETRYABLE, type CrmAdapter, type CrmErrorCategory } from "../crm/types";
import { createAdapter } from "./crm-factory";
import { many, one, service, withTenant, type Queryable } from "./db";
import { audit } from "./audit";
import { log } from "./log";

export const MAX_ATTEMPTS = 8;
export function backoffSeconds(attempt: number, rand = Math.random()): number {
  const base = Math.min(3600, 30 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.5 + rand * 0.5)); // "equal jitter"
}

interface Job { id: string; tenant_id: string; lead_id: string; revision: number; event_type: string; idempotency_key: string; attempts: number; last_error_code: string | null }

/** Claim due jobs. A job waits while an earlier revision of the same lead is unfinished (in-order delivery). */
async function claim(limit: number, tenantId?: string): Promise<Job[]> {
  // Leases that expired mid-call may have written: mark them for reconciliation.
  await service().query(`UPDATE outbox SET status='retry', last_error_code='lease_expired', updated_at=now() WHERE status='syncing' AND locked_until < now()`);
  return (await service().query<Job>(
    `UPDATE outbox SET status='syncing', attempts = attempts + 1, locked_until = now() + interval '2 minutes', updated_at = now()
     WHERE id IN (
       SELECT o.id FROM outbox o
       WHERE o.status IN ('pending','retry') AND o.next_attempt_at <= now() AND ($2::uuid IS NULL OR o.tenant_id = $2::uuid)
         AND NOT EXISTS (SELECT 1 FROM outbox p WHERE p.lead_id = o.lead_id AND p.revision < o.revision AND p.status IN ('pending','retry','syncing','manual_review'))
       ORDER BY o.created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, tenant_id, lead_id, revision, event_type, idempotency_key, attempts, last_error_code`, [limit, tenantId ?? null])).rows;
}

export async function processOutbox(opts: { limit?: number; tenantId?: string } = {}) {
  const jobs = await claim(opts.limit ?? 20, opts.tenantId);
  const results: { id: string; status: string; code?: string }[] = [];
  for (const job of jobs) {
    try { results.push({ id: job.id, ...(await runJob(job)) }); }
    catch (e) {
      log("error", "outbox.job_error", { job: job.id, err: (e as Error).name });
      await service().query(`UPDATE outbox SET status='retry', next_attempt_at = now() + make_interval(secs => $2), locked_until=NULL, last_error_code='internal' WHERE id=$1`, [job.id, backoffSeconds(job.attempts)]);
      results.push({ id: job.id, status: "retry", code: "internal" });
    }
  }
  return results;
}

async function setJob(tx: Queryable, job: Job, status: string, code: string | null, delaySec = 0) {
  await tx.query(`UPDATE outbox SET status=$2, last_error_code=$3, locked_until=NULL, next_attempt_at = now() + make_interval(secs => $4), updated_at=now() WHERE id=$1`, [job.id, status, code, delaySec]);
}
async function setLead(tx: Queryable, leadId: string, status: string) {
  await tx.query(`UPDATE leads SET sync_status=$2, updated_at=now() WHERE id=$1`, [leadId, status]);
}

type LeadRow = LeadForCrm & { id: string; revision: number; synced_revision: number; crm_contact_id: string | null; welcome_triggered_at: string | null; conversation_id: string };

/** Read (transaction) → CRM calls (no transaction held) → write (transaction). */
async function runJob(job: Job): Promise<{ status: string; code?: string }> {
  const t = job.tenant_id;
  const pre = await withTenant(t, async (tx) => {
    const lead = await one<LeadRow>(tx, `SELECT l.*, c.source_path FROM leads l JOIN conversations c ON c.id = l.conversation_id WHERE l.id = $1`, [job.lead_id]);
    if (!lead) { await setJob(tx, job, "superseded", "lead_deleted"); return { done: { status: "superseded" } }; }
    // Stale-write prevention: a newer revision carries the current data, so older jobs are coalesced.
    if (lead.synced_revision >= job.revision || lead.revision > job.revision) { await setJob(tx, job, "superseded", null); return { done: { status: "superseded" } }; }
    const integ = await one<{ provider: string; encrypted_secret: string | null; mapping_json: Partial<CrmMapping>; status: string }>(tx, `SELECT provider, encrypted_secret, mapping_json, status FROM integrations`);
    const inquiry = await one<{ granted: boolean; notice_version: string; recorded_at: string }>(tx, `SELECT granted, notice_version, recorded_at FROM consents WHERE conversation_id=$1 AND purpose='inquiry' ORDER BY recorded_at DESC, id DESC LIMIT 1`, [lead.conversation_id]);
    const marketing = await one<{ granted: boolean }>(tx, `SELECT granted FROM consents WHERE conversation_id=$1 AND purpose='marketing' ORDER BY recorded_at DESC, id DESC LIMIT 1`, [lead.conversation_id]);
    if (inquiry?.granted !== true) { await setJob(tx, job, "failed", "consent_withdrawn"); await setLead(tx, lead.id, "failed"); return { done: { status: "failed", code: "consent_withdrawn" } }; } // C09
    if (!integ || integ.status === "disabled" || !integ.encrypted_secret) { await setJob(tx, job, "failed", "integration_not_configured"); await setLead(tx, lead.id, "failed"); return { done: { status: "failed", code: "integration_not_configured" } }; }
    await setLead(tx, lead.id, "syncing");
    return { lead, integ, inquiry, marketing };
  });
  if ("done" in pre) return pre.done as { status: string; code?: string };
  const { lead, integ, inquiry, marketing } = pre;

  const adapter: CrmAdapter | null = createAdapter(integ);
  if (!adapter) return withTenant(t, (tx) => fail(tx, job, lead.id, "validation"));
  const mapping: CrmMapping = { ...DEFAULT_MAPPING, ...(integ.mapping_json ?? {}), customFields: { ...DEFAULT_MAPPING.customFields, ...(integ.mapping_json?.customFields ?? {}) } };
  const input = { ...toCrmInput(lead, { inquiry: true, marketing: marketing?.granted === true, noticeVersion: inquiry.notice_version, recordedAt: new Date(inquiry.recorded_at).toISOString() }, mapping), firstDelivery: !lead.welcome_triggered_at };
  let externalId = lead.crm_contact_id;

  // Reconcile before retrying a call that may have written (R03).
  if ((job.last_error_code === "timeout" || job.last_error_code === "lease_expired") && !adapter.capabilities.idempotentUpsert) {
    const found = await adapter.findContact({ email: lead.normalized_email, phone: lead.normalized_phone });
    if (!found.ok) return withTenant(t, (tx) => fail(tx, job, lead.id, found.category));
    if (found.value.ids.length > 1) return withTenant(t, async (tx) => { await setJob(tx, job, "manual_review", "reconcile_ambiguous"); await setLead(tx, lead.id, "manual_review"); return { status: "manual_review", code: "reconcile_ambiguous" }; });
    if (found.value.ids.length === 1) externalId = found.value.ids[0];
  }

  const up = await adapter.upsertContact(input, job.idempotency_key, externalId);
  if (!up.ok) return withTenant(t, (tx) => fail(tx, job, lead.id, up.category));
  externalId = up.value.id;
  if (adapter.capabilities.tags && input.tags.length) await adapter.applyTags(externalId, input.tags); // best effort; contact is already saved
  // The welcome automation fires once, on first capture, behind the inquiry permission gate (R07, C10).
  let welcome = lead.welcome_triggered_at;
  if (!welcome && adapter.capabilities.welcomeOnUpsert) welcome = new Date().toISOString(); // requested inside the upsert above
  if (!welcome && adapter.capabilities.workflows) {
    const w = await adapter.triggerWorkflow(externalId, mapping.workflow);
    if (w.ok) welcome = new Date().toISOString();
  }
  return withTenant(t, async (tx) => {
    await tx.query(`UPDATE leads SET crm_contact_id=$2, synced_revision=GREATEST(synced_revision,$3), welcome_triggered_at=$4,
      sync_status = CASE WHEN sync_status = 'manual_review' THEN 'manual_review' WHEN revision > $3 THEN 'pending' ELSE 'synced' END, updated_at=now() WHERE id=$1`, [lead.id, externalId, job.revision, welcome]);
    await setJob(tx, job, "synced", null);
    // A real acknowledged delivery proves the connection works.
    await tx.query(`UPDATE integrations SET status='ok', last_error_code=NULL, updated_at=now() WHERE status IN ('untested','error')`);
    return { status: "synced" };
  });
}

async function fail(tx: Queryable, job: Job, leadId: string, category: CrmErrorCategory): Promise<{ status: string; code: string }> {
  if (RETRYABLE.includes(category)) {
    if (job.attempts >= MAX_ATTEMPTS) {
      await setJob(tx, job, "dead", category); await setLead(tx, leadId, "failed");
      await audit(tx, job.tenant_id, null, "crm.dead_letter", "lead", leadId, { category });
      return { status: "dead", code: category };
    }
    await setJob(tx, job, "retry", category, backoffSeconds(job.attempts)); await setLead(tx, leadId, "pending");
    return { status: "retry", code: category };
  }
  // auth / validation / not_implemented need a configuration fix: no automatic retry, alert the admins (R04).
  await setJob(tx, job, "failed", category); await setLead(tx, leadId, "failed");
  if (category === "auth" || category === "not_implemented") {
    await tx.query(`UPDATE integrations SET status='error', last_error_code=$1, updated_at=now()`, [category]);
    await audit(tx, job.tenant_id, null, "alert.integration_error", "integration", null, { category });
  }
  return { status: "failed", code: category };
}

/** Re-queue failed/dead jobs after a configuration fix or an authorized manual retry. */
export async function requeue(tx: Queryable, leadId?: string): Promise<number> {
  const rows = await many<{ id: string }>(tx, `UPDATE outbox SET status='pending', next_attempt_at=now(), attempts=0, last_error_code=NULL, updated_at=now()
    WHERE status IN ('failed','dead','manual_review') ${leadId ? "AND lead_id = $1" : ""} RETURNING id`, leadId ? [leadId] : []);
  await tx.query(`UPDATE leads SET sync_status='pending', conflict_reason = NULL WHERE sync_status IN ('failed','manual_review') ${leadId ? "AND id = $1" : ""}`, leadId ? [leadId] : []);
  return rows.length;
}

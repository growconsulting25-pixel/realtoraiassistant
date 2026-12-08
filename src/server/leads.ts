/**
 * Lead persistence (spec §4–§5): a lead exists only with a name, one valid contact method, a project intent
 * and recorded inquiry permission. Lead + outbox row are written in the caller's transaction.
 */
import { isPriority, qualification } from "../core/engine";
import { summarize } from "../crm/mapping";
import type { ConvState, FieldKey } from "../core/types";
import { sha256 } from "./crypto";
import { many, one, type Queryable } from "./db";

const PROJECT_KEYS: FieldKey[] = ["area", "property_type", "budget", "timeline", "preapproval", "must_sell_first", "bedrooms", "sell_location", "sell_property_type", "listing_ref", "visit_timing",
  "first_time", "financing_profile", "invest_goal", "commercial_use", "occupancy", "listed_elsewhere"];

export async function latestConsent(tx: Queryable, conversationId: string, purpose: "inquiry" | "marketing") {
  return one<{ granted: boolean; notice_version: string; recorded_at: string }>(tx,
    `SELECT granted, notice_version, recorded_at FROM consents WHERE conversation_id = $1 AND purpose = $2 ORDER BY recorded_at DESC, id DESC LIMIT 1`, [conversationId, purpose]);
}

export interface LeadSyncResult { leadId: string | null; created: boolean; revision: number | null; conflict: string | null }

export async function syncLead(tx: Queryable, tenantId: string, conversationId: string, s: ConvState): Promise<LeadSyncResult> {
  const f = s.fields;
  const name = f.name?.status === "provided" ? String(f.name.value) : null;
  const email = f.email?.status === "provided" ? String(f.email.value) : null;
  const phone = f.phone?.status === "provided" ? String(f.phone.value) : null;
  const intents = s.intents.filter((i) => i !== "general");
  const consent = await latestConsent(tx, conversationId, "inquiry"); // the database record, not the model or the client, decides
  if (!name || (!email && !phone) || !intents.length || consent?.granted !== true) return { leadId: null, created: false, revision: null, conflict: null };

  const project: Record<string, string | number | null> = {};
  for (const k of PROJECT_KEYS) if (f[k]?.status === "provided") {
    project[k] = f[k]!.value;
    if (f[k]!.verified) project[`${k}_verified`] = f[k]!.verified!; // e.g. sell_location_verified = "adresses-quebec"
  }
  const qual = qualification(s), priority = isPriority(s);
  const summary = summarize(intents, project, s.locale);
  const channel = f.preferred_channel?.status === "provided" ? String(f.preferred_channel.value) : email ? "email" : "phone";
  const hash = sha256(JSON.stringify({ name, email, phone, channel, intents, project, qual, priority, lang: s.locale }));

  const existing = await one<{ id: string; revision: number; content_hash: string; sync_status: string }>(tx, `SELECT id, revision, content_hash, sync_status FROM leads WHERE conversation_id = $1 FOR UPDATE`, [conversationId]);
  if (existing && existing.content_hash === hash) return { leadId: existing.id, created: false, revision: existing.revision, conflict: null };

  // Dedupe within the tenant only (RLS scopes these rows); conflicting matches are flagged, never merged (R08).
  const matches = await many<{ id: string; normalized_email: string | null; normalized_phone: string | null }>(tx,
    `SELECT id, normalized_email, normalized_phone FROM leads WHERE conversation_id <> $1 AND ((normalized_email IS NOT NULL AND normalized_email = $2) OR (normalized_phone IS NOT NULL AND normalized_phone = $3))`, [conversationId, email, phone]);
  let conflict: string | null = null, duplicateOf: string | null = null;
  const emailIds = new Set(matches.filter((m) => email && m.normalized_email === email).map((m) => m.id));
  const phoneIds = new Set(matches.filter((m) => phone && m.normalized_phone === phone).map((m) => m.id));
  const contradicts = matches.some((m) => (email && m.normalized_email && m.normalized_email !== email && phoneIds.has(m.id)) || (phone && m.normalized_phone && m.normalized_phone !== phone && emailIds.has(m.id)));
  if ((emailIds.size && phoneIds.size && ![...emailIds].some((id) => phoneIds.has(id))) || contradicts) conflict = "email_phone_match_different_contacts";
  else if (matches.length) duplicateOf = matches[0].id;

  const status = conflict ? "manual_review" : "pending";
  let leadId: string, revision: number, created = false;
  if (!existing) {
    const r = await one<{ id: string }>(tx,
      `INSERT INTO leads (tenant_id, conversation_id, name, normalized_email, normalized_phone, preferred_channel, language, intents, project_json, qualification_status, priority, summary, sync_status, revision, content_hash, conflict_reason, duplicate_of)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,$15,$16) RETURNING id`,
      [tenantId, conversationId, name, email, phone, channel, s.locale, intents, JSON.stringify(project), qual, priority, summary, status, hash, conflict, duplicateOf]);
    leadId = r!.id; revision = 1; created = true;
  } else {
    revision = existing.revision + 1; leadId = existing.id;
    await tx.query(`UPDATE leads SET name=$2, normalized_email=$3, normalized_phone=$4, preferred_channel=$5, language=$6, intents=$7, project_json=$8, qualification_status=$9, priority=$10, summary=$11,
      sync_status = CASE WHEN $12 THEN 'manual_review' WHEN sync_status = 'manual_review' THEN 'manual_review' ELSE 'pending' END, revision=$13, content_hash=$14, conflict_reason = coalesce($15, conflict_reason), updated_at=now() WHERE id=$1`,
      [leadId, name, email, phone, channel, s.locale, intents, JSON.stringify(project), qual, priority, summary, !!conflict, revision, hash, conflict]);
  }
  await tx.query(`UPDATE consents SET lead_id = $1 WHERE conversation_id = $2 AND lead_id IS NULL`, [leadId, conversationId]);
  await tx.query(`INSERT INTO outbox (tenant_id, lead_id, revision, event_type, idempotency_key, status) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
    [tenantId, leadId, revision, revision === 1 ? "lead.created" : "lead.updated", `${leadId}:${revision}`, conflict ? "manual_review" : "pending"]);
  return { leadId, created, revision, conflict };
}

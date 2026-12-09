/** Realtor dashboard API (spec §6, §9). Every handler: membership check → RLS transaction → allowlisted input. */
import { resolveTxt } from "node:dns/promises";
import { z } from "zod";
import { looksLikeInjection } from "../core/safety";
import { INTENTS } from "../core/types";
import { DEFAULT_MAPPING } from "../crm/mapping";
import { parseWebhookToken } from "../crm/utilmo";
import { createAdapter } from "./crm-factory";
import { invalidateAssistants, loadAssistantForTenant } from "./assistants";
import { audit } from "./audit";
import { requireTenant, ROLE_RANK, type Role, type TenantAccess } from "./auth";
import { encrypt, randomToken } from "./crypto";
import { isUuid, many, one, service, withTenant, type Queryable } from "./db";

import { HttpError, json, readJson } from "./http";
import { processOutbox, requeue } from "./outbox";
import { quotaState } from "./usage";
import { aiAvailable, aiCheck } from "../providers";
import { createLink, ensureInvitedUser } from "./invitations";
import { siteHasSnippet } from "./site-check";
import { rateLimit } from "./ratelimit";

type Handler = (req: Request, acc: TenantAccess, tx: Queryable, params: string[]) => Promise<Response | unknown>;
interface Route { method: string; path: RegExp; role: Role; run: Handler; tx?: boolean }

const maskPii = (s: string) => s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[courriel masqué]").replace(/\+?\d[\d\s().-]{7,}\d/g, "[téléphone masqué]");

// ---------------------------------------------------------------- metrics (U02)
function range(url: URL) {
  const to = url.searchParams.get("to") ? new Date(url.searchParams.get("to")! + "T23:59:59.999Z") : new Date();
  const from = url.searchParams.get("from") ? new Date(url.searchParams.get("from")! + "T00:00:00Z") : new Date(to.getTime() - 30 * 86400_000);
  if (isNaN(+from) || isNaN(+to) || from > to) throw new HttpError(400, "invalid_range");
  if (+to - +from > 366 * 86400_000) throw new HttpError(400, "range_too_large");
  const tz = url.searchParams.get("tz") ?? "America/Toronto";
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new HttpError(400, "invalid_timezone"); }
  return { from, to, tz };
}

/** Cohort = eligible human conversations started in range (tests and visitor-less sessions excluded). */
const COHORT = `SELECT c.id FROM conversations c WHERE c.is_test = false AND c.started_at >= $1 AND c.started_at <= $2
  AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.role = 'visitor')`;

async function metrics(req: Request, _a: TenantAccess, tx: Queryable) {
  const { from, to, tz } = range(new URL(req.url));
  const p = [from, to];
  const n = async (sql: string, extra: unknown[] = []) => Number((await one<{ n: string }>(tx, sql, [...p, ...extra]))?.n ?? 0);
  const conversations = await n(`SELECT count(*) n FROM (${COHORT}) x`);
  const leads = await n(`SELECT count(*) n FROM leads l WHERE l.conversation_id IN (${COHORT})`);
  const qualified = await n(`SELECT count(*) n FROM leads l WHERE l.qualification_status='qualified' AND l.conversation_id IN (${COHORT})`);
  const priority = await n(`SELECT count(*) n FROM leads l WHERE l.priority AND l.conversation_id IN (${COHORT})`);
  const syncErrors = await n(`SELECT count(*) n FROM leads l WHERE l.sync_status IN ('failed','manual_review') AND l.conversation_id IN (${COHORT})`);
  const synced = await n(`SELECT count(*) n FROM leads l WHERE l.sync_status='synced' AND l.conversation_id IN (${COHORT})`);
  const byIntent = await many<{ intent: string; n: number }>(tx, `SELECT i AS intent, count(*)::int n FROM leads l, unnest(l.intents) i WHERE l.conversation_id IN (${COHORT}) GROUP BY i ORDER BY n DESC`, p);
  const daily = await many<{ day: string; conversations: number; leads: number }>(tx,
    `SELECT to_char(date_trunc('day', c.started_at AT TIME ZONE $3), 'YYYY-MM-DD') AS day, count(*)::int AS conversations, count(l.id)::int AS leads
     FROM conversations c LEFT JOIN leads l ON l.conversation_id = c.id WHERE c.id IN (${COHORT}) GROUP BY 1 ORDER BY 1`, [...p, tz]);
  const cost = await one<{ micro: string; tin: string; tout: string }>(tx, `SELECT coalesce(sum(estimated_cost_micro_cad),0) micro, coalesce(sum(tokens_in),0) tin, coalesce(sum(tokens_out),0) tout FROM usage_events WHERE event_type='model_call' AND occurred_at >= $1 AND occurred_at <= $2`, p);
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  return { from: from.toISOString(), to: to.toISOString(), tz, totals: { conversations, leads, qualified, priority, sync_errors: syncErrors, synced, conversion_rate: pct(leads, conversations), qualified_rate: pct(qualified, leads), crm_delivery_rate: pct(synced, leads),
    est_model_cost_cad: Number(cost?.micro ?? 0) / 1_000_000, tokens: Number(cost?.tin ?? 0) + Number(cost?.tout ?? 0) }, by_intent: byIntent, daily };
}

// ---------------------------------------------------------------- leads & conversations
async function listLeads(req: Request, a: TenantAccess, tx: Queryable) {
  const u = new URL(req.url).searchParams;
  const where: string[] = ["true"], p: unknown[] = [];
  const add = (sql: string, v: unknown) => { p.push(v); where.push(sql.replace("?", `$${p.length}`)); };
  if (u.get("q")) add(`(l.name ILIKE ? OR l.normalized_email ILIKE $${p.length + 1} OR l.summary ILIKE $${p.length + 1})`, `%${u.get("q")!.slice(0, 80)}%`);
  if (u.get("intent")) add(`? = ANY(l.intents)`, u.get("intent"));
  if (u.get("status")) add(`l.qualification_status = ?`, u.get("status"));
  if (u.get("sync")) add(`l.sync_status = ?`, u.get("sync"));
  if (u.get("from")) add(`l.created_at >= ?`, u.get("from"));
  if (u.get("to")) add(`l.created_at < (?::date + 1)`, u.get("to"));
  const page = Math.max(0, Number(u.get("page") ?? 0)), size = 50;
  const rows = await many<Record<string, unknown>>(tx, `SELECT l.id, l.name, l.normalized_email, l.normalized_phone, l.preferred_channel, l.intents, l.qualification_status, l.priority, l.summary, l.sync_status, l.crm_contact_id, l.revision, l.created_at, l.updated_at, l.conflict_reason
    FROM leads l WHERE ${where.join(" AND ")} ORDER BY l.created_at DESC LIMIT ${size + 1} OFFSET ${page * size}`, p);
  const items = rows.slice(0, size).map((r) => (a.role === "viewer" ? { ...r, normalized_email: r.normalized_email ? "•••" : null, normalized_phone: r.normalized_phone ? "•••" : null } : r));
  return { items, page, hasMore: rows.length > size };
}

async function getLead(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  if (!isUuid(id)) throw new HttpError(404, "not_found");
  const lead = await one<Record<string, unknown>>(tx, `SELECT * FROM leads WHERE id = $1`, [id]);
  if (!lead) throw new HttpError(404, "not_found");
  const consents = await many(tx, `SELECT purpose, channel, granted, notice_version, recorded_at, evidence_ref FROM consents WHERE conversation_id = $1 ORDER BY recorded_at`, [lead.conversation_id]);
  const deliveries = await many(tx, `SELECT revision, event_type, status, attempts, last_error_code, next_attempt_at, updated_at FROM outbox WHERE lead_id = $1 ORDER BY revision`, [id]);
  if (a.role === "viewer") { lead.normalized_email = lead.normalized_email ? "•••" : null; lead.normalized_phone = lead.normalized_phone ? "•••" : null; }
  delete lead.content_hash;
  return { lead, consents, deliveries };
}

async function retryLead(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  if (!isUuid(id)) throw new HttpError(404, "not_found");
  const n = await requeue(tx, id);
  await audit(tx, a.tenantId, a.userId, "lead.sync_retry", "lead", id, { jobs: n });
  return { requeued: n };
}

async function eraseLead(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  const l = isUuid(id) ? await one<{ conversation_id: string }>(tx, `SELECT conversation_id FROM leads WHERE id = $1`, [id]) : null;
  if (!l) throw new HttpError(404, "not_found");
  await tx.query(`DELETE FROM conversations WHERE id = $1`, [l.conversation_id]); // cascades: messages, lead, consents, outbox
  await audit(tx, a.tenantId, a.userId, "lead.erased", "lead", id, { reason: "access_request_or_admin" });
  return { erased: true };
}

const csvCell = (v: unknown) => { let s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("|") : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
async function exportLeads(_r: Request, a: TenantAccess, tx: Queryable) {
  const rows = await many<Record<string, unknown>>(tx, `SELECT id, created_at, name, normalized_email, normalized_phone, preferred_channel, language, intents, qualification_status, priority, summary, sync_status, crm_contact_id FROM leads ORDER BY created_at DESC LIMIT 10000`);
  await audit(tx, a.tenantId, a.userId, "lead.export", "lead", null, { count: rows.length });
  const cols = ["id", "created_at", "name", "normalized_email", "normalized_phone", "preferred_channel", "language", "intents", "qualification_status", "priority", "summary", "sync_status", "crm_contact_id"];
  return new Response([cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=leads.csv", "cache-control": "no-store" } });
}

async function listConversations(req: Request, _a: TenantAccess, tx: Queryable) {
  const u = new URL(req.url).searchParams;
  const page = Math.max(0, Number(u.get("page") ?? 0));
  const tests = u.get("tests") === "1";
  const items = await many(tx, `SELECT c.id, c.started_at, c.last_seen_at, c.locale, c.state, c.intent_json, c.is_test, c.source_path, l.id AS lead_id, l.name AS lead_name,
      (SELECT count(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.role='visitor') AS visitor_messages
    FROM conversations c LEFT JOIN leads l ON l.conversation_id = c.id WHERE c.is_test = $1 ORDER BY c.started_at DESC LIMIT 51 OFFSET ${page * 50}`, [tests]);
  return { items: items.slice(0, 50), page, hasMore: items.length > 50 };
}

async function getConversation(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  if (!isUuid(id)) throw new HttpError(404, "not_found");
  const c = await one<Record<string, any>>(tx, `SELECT id, started_at, last_seen_at, locale, state, intent_json, collected_fields_json, is_test, source_path FROM conversations WHERE id = $1`, [id]);
  if (!c) throw new HttpError(404, "not_found");
  const msgs = await many<{ role: string; content: string; created_at: string; model_metadata: Record<string, unknown> }>(tx, `SELECT role, content, created_at, model_metadata FROM messages WHERE conversation_id = $1 ORDER BY created_at, id`, [id]);
  const masked = a.role === "viewer";
  const fields = c.collected_fields_json?.fields ?? {};
  if (masked) for (const k of ["email", "phone"]) if (fields[k]) fields[k] = { ...fields[k], value: "•••", evidence: "•••" };
  return { conversation: { ...c, collected_fields_json: undefined, fields, pending: c.collected_fields_json?.pending }, messages: msgs.map((m) => ({ ...m, content: masked ? maskPii(m.content) : m.content, model_metadata: { source: m.model_metadata?.source, fallback: m.model_metadata?.fallback, faq_ids: m.model_metadata?.faq_ids } })) };
}

// ---------------------------------------------------------------- assistant, profile, domains
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const imageUrl = z.string().max(300_000).refine((s) => s === "" || /^\/brand\/[\w.-]+$/.test(s) || /^https:\/\/[^\s"'<>]+$/.test(s) || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s), "invalid image");
const AssistantPatch = z.object({
  theme: z.object({ assistantName: z.string().min(1).max(40), primaryColor: color, accentColor: color, textColor: color, backgroundColor: color, logoUrl: imageUrl, avatarUrl: imageUrl,
    launcherLabelFr: z.string().max(40), launcherLabelEn: z.string().max(40), position: z.enum(["right", "left"]), radius: z.number().int().min(0).max(28) }).partial().optional(),
  welcome_fr: z.string().max(500).optional(), welcome_en: z.string().max(500).optional(),
  enabled_intents: z.array(z.enum(INTENTS)).max(9).optional(),
  status: z.enum(["draft", "active", "paused"]).optional(),
  ai_mode: z.enum(["guided", "smart"]).optional(),
}).strict();

async function getAssistant(_r: Request, a: TenantAccess) {
  const ctx = await loadAssistantForTenant(a.tenantId);
  if (!ctx) throw new HttpError(404, "not_found");
  return { publicId: ctx.publicId, status: ctx.status, theme: ctx.theme, welcome: ctx.welcome, enabledIntents: ctx.broker.enabledIntents, isDemo: ctx.isDemo, aiMode: ctx.broker.aiMode ?? "guided", aiAvailable: aiAvailable() };
}
async function patchAssistant(req: Request, a: TenantAccess, tx: Queryable) {
  const b = AssistantPatch.parse(await readJson(req, 400_000));
  if (b.theme) await tx.query(`UPDATE assistants SET theme_json = theme_json || $1::jsonb, updated_at = now()`, [JSON.stringify(b.theme)]);
  if (b.welcome_fr !== undefined) await tx.query(`UPDATE assistants SET welcome_fr = $1, updated_at = now()`, [b.welcome_fr]);
  if (b.welcome_en !== undefined) await tx.query(`UPDATE assistants SET welcome_en = $1, updated_at = now()`, [b.welcome_en]);
  if (b.enabled_intents) await tx.query(`UPDATE assistants SET enabled_intents = $1, updated_at = now()`, [b.enabled_intents]);
  if (b.ai_mode) { await tx.query(`UPDATE assistants SET ai_mode = $1, updated_at = now()`, [b.ai_mode]); await audit(tx, a.tenantId, a.userId, `assistant.ai_mode_${b.ai_mode}`, "assistant", null); }
  if (b.status) { await tx.query(`UPDATE assistants SET status = $1, updated_at = now()`, [b.status]); await audit(tx, a.tenantId, a.userId, `assistant.${b.status}`, "assistant", null); }
  else await audit(tx, a.tenantId, a.userId, "assistant.updated", "assistant", null, { keys: Object.keys(b) });
  invalidateAssistants();
  return { ok: true };
}

const httpsUrlLoose = z.string().max(300).refine((s) => s === "" || /^https:\/\/[^\s"'<>]+$/.test(s), "https URL required");
const httpsUrl = z.string().max(300).refine((s) => s === "" || /^https:\/\/[^\s"'<>]+$/.test(s), "https URL required");
const safeText = (max: number) => z.string().max(max).refine((t) => !looksLikeInjection(t) && !/<\s*\/?\s*[a-z!]/i.test(t), "Text cannot contain instructions to the assistant or HTML.");
const Partner = z.object({ type: z.enum(["mortgage", "notary", "inspector", "appraiser", "other"]), name: safeText(80).pipe(z.string().min(2)), company: safeText(80).optional(),
  phone: z.string().max(30).regex(/^[\d\s()+.-]*$/).optional(), email: z.string().email().max(120).or(z.literal("")).optional(), url: httpsUrlLoose.optional() }).strict();
const AreaNote = z.object({ area: safeText(60).pipe(z.string().min(2)), fr: safeText(300), en: safeText(300) }).strict();
const ProfilePatch = z.object({ name: z.string().max(120), agency: z.string().max(120), licence_scope: z.string().max(60), bio_fr: z.string().max(2000), bio_en: z.string().max(2000),
  areas: z.array(z.string().min(1).max(60)).max(50), public_email: z.string().email().max(200).or(z.literal("")), public_phone: z.string().max(30), website: httpsUrl, privacy_url: httpsUrl, booking_url: httpsUrl,
  commission_fr: safeText(600), commission_en: safeText(600), partners: z.array(Partner).max(20), area_notes: z.array(AreaNote).max(30) }).partial().strict();

async function getProfile(_r: Request, _a: TenantAccess, tx: Queryable) {
  const p = await one<Record<string, unknown>>(tx, `SELECT name, agency, licence_scope, bio_fr, bio_en, areas, public_email, public_phone, website, privacy_url, booking_url, commission_fr, commission_en, partners_json, area_notes_json FROM broker_profiles`);
  if (!p) return p;
  const { partners_json, area_notes_json, ...rest } = p;
  return { ...rest, partners: partners_json ?? [], area_notes: area_notes_json ?? [] };
}
async function patchProfile(req: Request, a: TenantAccess, tx: Queryable) {
  const b = ProfilePatch.parse(await readJson(req));
  const COL: Record<string, string> = { partners: "partners_json", area_notes: "area_notes_json" };
  const keys = Object.keys(b) as (keyof typeof b)[];
  // Only the optional contact/link columns may be cleared to NULL; text columns are NOT NULL and keep "".
  const NULLABLE = new Set(["public_email", "public_phone", "website", "privacy_url", "booking_url"]);
  const val = (k: keyof typeof b) => (k === "partners" || k === "area_notes" ? JSON.stringify(b[k]) : NULLABLE.has(k) && b[k] === "" ? null : b[k]);
  if (keys.length) await tx.query(`UPDATE broker_profiles SET ${keys.map((k, i) => `${COL[k] ?? k} = $${i + 1}`).join(", ")}, updated_at = now()`, keys.map(val));
  await audit(tx, a.tenantId, a.userId, "profile.updated", "broker_profile", null, { keys });
  invalidateAssistants();
  return { ok: true };
}

function normalizeHost(input: string): string {
  let h = input.trim().toLowerCase();
  try { if (h.includes("://")) h = new URL(h).hostname; } catch { throw new HttpError(400, "invalid_domain"); }
  h = h.replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/^www\./, "");
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(h)) throw new HttpError(400, "invalid_domain");
  return h;
}
let dnsTxt: (name: string) => Promise<string[][]> = resolveTxt;
export function setDnsResolver(fn: typeof dnsTxt) { dnsTxt = fn; }

async function listDomains(_r: Request, _a: TenantAccess, tx: Queryable) {
  return many(tx, `SELECT id, hostname, verified_at, verification_token, created_at FROM domains ORDER BY created_at`).then((items) => ({ items: items.map((d: any) => ({ ...d, txt_name: `_utilmo-ai.${d.hostname}`, txt_value: `utilmo-ai-verify=${d.verification_token}` })) }));
}
async function addDomain(req: Request, a: TenantAccess, tx: Queryable) {
  const { hostname } = z.object({ hostname: z.string().max(300) }).parse(await readJson(req));
  const h = normalizeHost(hostname);
  const asst = await one<{ id: string }>(tx, `SELECT id FROM assistants`);
  await tx.query(`INSERT INTO domains (assistant_id, tenant_id, hostname, verification_token) VALUES ($1,$2,$3,$4) ON CONFLICT (assistant_id, hostname) DO NOTHING`, [asst!.id, a.tenantId, h, randomToken(16)]);
  await audit(tx, a.tenantId, a.userId, "domain.added", "domain", h);
  invalidateAssistants();
  return { ok: true, hostname: h };
}
async function verifyDomain(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  const d = isUuid(id) ? await one<{ hostname: string; verification_token: string }>(tx, `SELECT hostname, verification_token FROM domains WHERE id = $1`, [id]) : null;
  if (!d) throw new HttpError(404, "not_found");
  let records: string[][] = [];
  try { records = await Promise.race([dnsTxt(`_utilmo-ai.${d.hostname}`), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("dns_timeout")), 5000))]); } catch { records = []; }
  const ok = records.some((r) => r.join("") === `utilmo-ai-verify=${d.verification_token}`);
  if (ok) await tx.query(`UPDATE domains SET verified_at = now() WHERE id = $1`, [id]);
  await audit(tx, a.tenantId, a.userId, ok ? "domain.verified" : "domain.verify_failed", "domain", d.hostname);
  invalidateAssistants();
  return { verified: ok };
}
async function deleteDomain(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  if (!isUuid(id)) throw new HttpError(404, "not_found");
  await tx.query(`DELETE FROM domains WHERE id = $1`, [id]);
  await audit(tx, a.tenantId, a.userId, "domain.removed", "domain", id);
  invalidateAssistants();
  return { ok: true };
}

// ---------------------------------------------------------------- CRM integration
const MAP_KEY = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);
const IntegrationPut = z.object({
  provider: z.enum(["mock", "utilmo"]),
  secret: z.string().min(8).max(500).optional(),               // write-only
  mapping: z.object({ utilmo: z.object({ actionPlan: z.string().regex(/^(\d+(,\d+)*)?$/).max(200).optional(), funnelId: z.string().regex(/^\d*$/).max(20).optional(),
      smsFunnelId: z.string().regex(/^\d*$/).max(20).optional(), notify: z.boolean().optional(), source: z.string().max(60).regex(/^[\p{L}\d .,'_-]*$/u).optional(),
      types: z.partialRecord(z.enum(["buyer", "seller", "investor", "valuation", "visit", "rental", "handover"]), z.string().max(40).regex(/^[\p{L}\d _-]*$/u)).optional() }).strict().optional(),
    customFields: z.partialRecord(z.enum(["area", "sell_location", "property_type", "budget", "timeline", "preapproval", "must_sell_first", "listing_ref", "bedrooms", "visit_timing", "first_time", "financing_profile", "invest_goal", "commercial_use", "occupancy", "listed_elsewhere"]), MAP_KEY).optional(), tagPrefix: MAP_KEY.optional(), workflow: MAP_KEY.optional() }).optional(),
  enabled: z.boolean().optional(),
}).strict();

async function getIntegration(_r: Request, _a: TenantAccess, tx: Queryable) {
  const i = await one<Record<string, unknown>>(tx, `SELECT provider, secret_hint, mapping_json, status, last_test_at, last_error_code, updated_at FROM integrations`);
  return { integration: i ? { ...i, secret: i.secret_hint ? `••••${i.secret_hint}` : null, secret_hint: undefined } : null, defaults: DEFAULT_MAPPING,
    providers: [{ id: "mock", label: "Mock CRM (sandbox)", available: true }, { id: "utilmo", label: "Utilmo CRM (webhook)", available: true }] };
}
async function putIntegration(req: Request, a: TenantAccess, tx: Queryable) {
  const b = IntegrationPut.parse(await readJson(req));
  let secretValue = b.secret;
  if (secretValue && b.provider === "utilmo") {
    // Utilmo: the webhook URL from Profile → Internal webhook (only app.utilmo.com accepted); its token is stored encrypted.
    const t = parseWebhookToken(secretValue);
    if (!t) throw new HttpError(400, "invalid_webhook_url", "Paste the webhook URL shown in Utilmo (https://app.utilmo.com/webhook/…).");
    secretValue = t;
  }
  const cur = await one<{ id: string }>(tx, `SELECT id FROM integrations`);
  const enc = secretValue ? encrypt(secretValue) : null, hint = secretValue ? secretValue.slice(-4) : null;
  const status = b.enabled === false ? "disabled" : "untested";
  if (cur) await tx.query(`UPDATE integrations SET provider=$1, encrypted_secret=coalesce($2, encrypted_secret), secret_hint=coalesce($3, secret_hint), mapping_json=coalesce($4, mapping_json), status=$5, last_error_code=NULL, updated_at=now()`, [b.provider, enc, hint, b.mapping ? JSON.stringify(b.mapping) : null, status]);
  else await tx.query(`INSERT INTO integrations (tenant_id, provider, encrypted_secret, secret_hint, mapping_json, status) VALUES ($1,$2,$3,$4,$5,$6)`, [a.tenantId, b.provider, enc, hint, JSON.stringify(b.mapping ?? {}), status]);
  await audit(tx, a.tenantId, a.userId, "integration.updated", "integration", b.provider, { secret_changed: !!b.secret, mapping_changed: !!b.mapping });
  return { ok: true };
}
async function testIntegration(_r: Request, a: TenantAccess, tx: Queryable) {
  const i = await one<{ provider: string; encrypted_secret: string | null }>(tx, `SELECT provider, encrypted_secret FROM integrations`);
  if (!i) throw new HttpError(400, "integration_not_configured");
  const adapter = createAdapter(i);
  const r = adapter ? await adapter.testConnection() : { ok: false as const, category: "validation" as const };
  await tx.query(`UPDATE integrations SET status=$1, last_error_code=$2, last_test_at=now()`, [r.ok ? "ok" : "error", r.ok ? null : r.category]);
  let requeued = 0;
  if (r.ok) requeued = await requeue(tx); // a fixed configuration resumes deliveries that failed on it
  await audit(tx, a.tenantId, a.userId, "integration.tested", "integration", i.provider, { ok: r.ok, category: r.ok ? null : r.category });
  return { ok: r.ok, error: r.ok ? null : r.category, requeued };
}

// ---------------------------------------------------------------- knowledge (U04)
const CUSTOM_TOPICS = ["broker", "services", "territory", "process", "general"] as const; // broker facts only; never regulated topics
const Article = z.object({ topic: z.enum(CUSTOM_TOPICS), fr: z.object({ question: z.string().min(3).max(300), answer: z.string().min(3).max(1200) }), en: z.object({ question: z.string().min(3).max(300), answer: z.string().min(3).max(1200) }) }).strict();

async function listKnowledge(_r: Request, _a: TenantAccess, tx: Queryable) {
  const rows = await many<Record<string, unknown>>(tx, `SELECT id, tenant_id, paired_key, locale, topic, question, answer, regulated, status, version, reviewed_at, review_due_at, source_url, updated_at FROM knowledge_articles ORDER BY tenant_id NULLS FIRST, paired_key, locale`);
  return { global: rows.filter((r) => !r.tenant_id), custom: rows.filter((r) => r.tenant_id) };
}
/** Broker-authored answers are shown to visitors and given to the model as data: refuse instructions and markup (S03/S04). */
function assertSafeArticle(b: z.infer<typeof Article>) {
  for (const l of ["fr", "en"] as const) for (const t of [b[l].question, b[l].answer]) {
    if (looksLikeInjection(t) || /<\s*\/?\s*[a-z!]/i.test(t)) throw new HttpError(400, "unsafe_content", "Answers cannot contain instructions to the assistant or HTML.");
  }
}
async function createKnowledge(req: Request, a: TenantAccess, tx: Queryable) {
  const b = Article.parse(await readJson(req));
  assertSafeArticle(b);
  const key = "custom-" + randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "x");
  for (const l of ["fr", "en"] as const) await tx.query(`INSERT INTO knowledge_articles (tenant_id, paired_key, locale, topic, question, answer, regulated, status) VALUES ($1,$2,$3,$4,$5,$6,false,'draft')`, [a.tenantId, key, l, b.topic, b[l].question, b[l].answer]);
  await audit(tx, a.tenantId, a.userId, "knowledge.created", "knowledge", key);
  return { paired_key: key };
}
async function updateKnowledge(req: Request, a: TenantAccess, tx: Queryable, [key]: string[]) {
  const b = Article.parse(await readJson(req));
  assertSafeArticle(b);
  let n = 0;
  for (const l of ["fr", "en"] as const) n += (await tx.query(`UPDATE knowledge_articles SET topic=$2, question=$3, answer=$4, status='draft', version=version+1, updated_at=now() WHERE paired_key=$1 AND locale=$5 AND tenant_id IS NOT NULL RETURNING id`, [key, b.topic, b[l].question, b[l].answer, l])).rows.length;
  if (!n) throw new HttpError(404, "not_found"); // global articles are read-only for brokers (and invisible to UPDATE under RLS)
  await audit(tx, a.tenantId, a.userId, "knowledge.updated", "knowledge", key);
  return { ok: true };
}
async function setKnowledgeStatus(req: Request, a: TenantAccess, tx: Queryable, [key]: string[]) {
  const { status } = z.object({ status: z.enum(["published", "draft", "archived"]) }).parse(await readJson(req));
  const r = await tx.query(`UPDATE knowledge_articles SET status=$2, reviewed_at = CASE WHEN $2='published' THEN now() ELSE reviewed_at END, updated_at=now() WHERE paired_key=$1 AND tenant_id IS NOT NULL RETURNING id`, [key, status]);
  if (!r.rows.length) throw new HttpError(404, "not_found");
  await audit(tx, a.tenantId, a.userId, `knowledge.${status}`, "knowledge", key);
  return { ok: true };
}

// ---------------------------------------------------------------- account, onboarding, audit
async function account(_r: Request, _a: TenantAccess, tx: Queryable) {
  const t = await one(tx, `SELECT name, status, retention_days, locale, is_demo FROM tenants`);
  const sub = await one(tx, `SELECT provider, plan, status, period_end, conversation_allowance, over_quota_mode FROM subscriptions`);
  return { tenant: t, subscription: sub, usage: await quotaState(tx) };
}
async function patchAccount(req: Request, a: TenantAccess, tx: Queryable) {
  const b = z.object({ retention_days: z.number().int().min(30).max(3650).optional(), locale: z.enum(["fr", "en"]).optional() }).strict().parse(await readJson(req));
  if (b.retention_days) await tx.query(`UPDATE tenants SET retention_days=$1`, [b.retention_days]);
  if (b.locale) await tx.query(`UPDATE tenants SET locale=$1`, [b.locale]);
  await audit(tx, a.tenantId, a.userId, "account.updated", "tenant", a.tenantId, b);
  invalidateAssistants();
  return { ok: true };
}
async function onboarding(_r: Request, _a: TenantAccess, tx: Queryable) {
  const p = await one<{ name: string; agency: string; privacy_url: string | null }>(tx, `SELECT name, agency, privacy_url FROM broker_profiles`);
  const asst = await one<{ status: string; theme_json: Record<string, unknown> }>(tx, `SELECT status, theme_json FROM assistants`);
  const has = async (sql: string) => !!(await one(tx, sql));
  const steps = [
    { id: "profile", done: !!(p?.name && p?.agency && p?.privacy_url) },
    { id: "domain", done: await has(`SELECT 1 FROM domains WHERE verified_at IS NOT NULL LIMIT 1`) },
    { id: "crm", done: await has(`SELECT 1 FROM integrations WHERE status = 'ok'`) },
    { id: "branding", done: Object.keys(asst?.theme_json ?? {}).length > 0 },
    { id: "test", done: await has(`SELECT 1 FROM conversations WHERE is_test LIMIT 1`) },
    { id: "activate", done: asst?.status === "active" },
  ];
  return { steps, complete: steps.every((s) => s.done) };
}
// ---------------------------------------------------------------- team (invitations, roles)
async function listTeam(_r: Request, a: TenantAccess) {
  const rows = await withTenant(a.tenantId, (tx) => many<{ user_id: string; role: Role; created_at: string }>(tx, `SELECT user_id, role, created_at FROM memberships ORDER BY created_at`));
  const users = rows.length ? await many<{ id: string; email: string; name: string | null; last_login_at: string | null; password_set: boolean }>(service(),
    `SELECT id, email, name, last_login_at, password_set FROM users WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.user_id)]) : [];
  const pending = await many<{ email: string; role: Role; expires_at: string }>(service(),
    `SELECT email, role, expires_at FROM invitations WHERE purpose = 'invite' AND tenant_id = $1 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [a.tenantId]);
  return { members: rows.map((r) => ({ ...r, ...users.find((u) => u.id === r.user_id) })), pending };
}
async function inviteMember(req: Request, a: TenantAccess) {
  const b = z.object({ email: z.string().email().max(200), role: z.enum(["owner", "admin", "agent", "viewer"]) }).parse(await readJson(req));
  if (ROLE_RANK[b.role] > ROLE_RANK[a.role]) throw new HttpError(403, "forbidden", "You cannot invite someone with more rights than you.");
  await ensureInvitedUser(b.email);
  const link = await createLink({ purpose: "invite", email: b.email, tenantId: a.tenantId, role: b.role, createdBy: a.userId, origin: new URL(req.url).origin });
  await withTenant(a.tenantId, (tx) => audit(tx, a.tenantId, a.userId, "team.invited", "user", null, { role: b.role }));
  return link;
}
async function ownersLeft(tx: Queryable, exceptUser: string) {
  return Number((await one<{ n: string }>(tx, `SELECT count(*) n FROM memberships WHERE role='owner' AND user_id <> $1`, [exceptUser]))?.n ?? 0);
}
async function changeRole(req: Request, a: TenantAccess, tx: Queryable, [uid]: string[]) {
  const { role } = z.object({ role: z.enum(["owner", "admin", "agent", "viewer"]) }).parse(await readJson(req));
  const cur = isUuid(uid) ? await one<{ role: Role }>(tx, `SELECT role FROM memberships WHERE user_id = $1`, [uid]) : null;
  if (!cur) throw new HttpError(404, "not_found");
  if (ROLE_RANK[role] > ROLE_RANK[a.role] || ROLE_RANK[cur.role] > ROLE_RANK[a.role]) throw new HttpError(403, "forbidden");
  if (cur.role === "owner" && role !== "owner" && (await ownersLeft(tx, uid)) === 0) throw new HttpError(400, "last_owner", "The account must keep at least one owner.");
  await tx.query(`UPDATE memberships SET role = $2 WHERE user_id = $1`, [uid, role]);
  await audit(tx, a.tenantId, a.userId, "team.role_changed", "user", uid, { role });
  return { ok: true };
}
async function removeMember(_r: Request, a: TenantAccess, tx: Queryable, [uid]: string[]) {
  const cur = isUuid(uid) ? await one<{ role: Role }>(tx, `SELECT role FROM memberships WHERE user_id = $1`, [uid]) : null;
  if (!cur) throw new HttpError(404, "not_found");
  if (ROLE_RANK[cur.role] > ROLE_RANK[a.role]) throw new HttpError(403, "forbidden");
  if (cur.role === "owner" && (await ownersLeft(tx, uid)) === 0) throw new HttpError(400, "last_owner", "The account must keep at least one owner.");
  await tx.query(`DELETE FROM memberships WHERE user_id = $1`, [uid]);
  await audit(tx, a.tenantId, a.userId, "team.removed", "user", uid);
  return { ok: true };
}

// ---------------------------------------------------------------- simpler domain verification (point 3)
async function checkInstall(_r: Request, a: TenantAccess, _tx: Queryable, [id]: string[]) {
  // Read → fetch the site (no transaction held during the network call) → write.
  const pre = await withTenant(a.tenantId, async (tx) => ({
    d: isUuid(id) ? await one<{ hostname: string }>(tx, `SELECT hostname FROM domains WHERE id = $1`, [id]) : null,
    asst: await one<{ public_id: string }>(tx, `SELECT public_id FROM assistants`),
  }));
  if (!pre.d || !pre.asst) throw new HttpError(404, "not_found");
  if (!(await rateLimit(`installcheck:${a.tenantId}`, 10, 300))) throw new HttpError(429, "rate_limited");
  const r = await siteHasSnippet(pre.d.hostname, pre.asst.public_id);
  await withTenant(a.tenantId, async (tx) => {
    if (r.found) await tx.query(`UPDATE domains SET verified_at = now() WHERE id = $1`, [id]);
    await audit(tx, a.tenantId, a.userId, r.found ? "domain.verified_by_install" : "domain.install_check_failed", "domain", pre.d!.hostname, { reason: r.reason ?? null });
  });
  invalidateAssistants();
  return { verified: r.found, reason: r.reason ?? null };
}
async function approveDomain(_r: Request, a: TenantAccess, tx: Queryable, [id]: string[]) {
  if (!a.superAdmin) throw new HttpError(403, "forbidden", "Only Utilmo staff can approve a domain manually.");
  const d = isUuid(id) ? await one<{ hostname: string }>(tx, `SELECT hostname FROM domains WHERE id = $1`, [id]) : null;
  if (!d) throw new HttpError(404, "not_found");
  await tx.query(`UPDATE domains SET verified_at = now() WHERE id = $1`, [id]);
  await audit(tx, a.tenantId, a.userId, "domain.approved_by_staff", "domain", d.hostname);
  invalidateAssistants();
  return { verified: true };
}

async function aiCheckRoute(_r: Request, a: TenantAccess) {
  if (!(await rateLimit(`aicheck:${a.tenantId}`, 5, 300))) throw new HttpError(429, "rate_limited");
  const ctx = await loadAssistantForTenant(a.tenantId);
  return { ...(await aiCheck()), aiMode: ctx?.broker.aiMode ?? "guided" };
}
async function auditLog(_r: Request, _a: TenantAccess, tx: Queryable) {
  return { items: await many(tx, `SELECT action, resource_type, resource_id, actor_id, redacted_metadata, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 200`) };
}

const ROUTES: Route[] = [
  { method: "GET", path: /^\/metrics$/, role: "viewer", run: metrics },
  { method: "GET", path: /^\/leads$/, role: "viewer", run: listLeads },
  { method: "GET", path: /^\/leads\/export\.csv$/, role: "admin", run: exportLeads },
  { method: "GET", path: /^\/leads\/([^/]+)$/, role: "viewer", run: getLead },
  { method: "POST", path: /^\/leads\/([^/]+)\/retry$/, role: "agent", run: retryLead },
  { method: "DELETE", path: /^\/leads\/([^/]+)$/, role: "admin", run: eraseLead },
  { method: "GET", path: /^\/conversations$/, role: "viewer", run: listConversations },
  { method: "GET", path: /^\/conversations\/([^/]+)$/, role: "viewer", run: getConversation },
  { method: "GET", path: /^\/assistant$/, role: "viewer", run: getAssistant, tx: false },
  { method: "PATCH", path: /^\/assistant$/, role: "admin", run: patchAssistant },
  { method: "GET", path: /^\/profile$/, role: "viewer", run: getProfile },
  { method: "PATCH", path: /^\/profile$/, role: "admin", run: patchProfile },
  { method: "GET", path: /^\/domains$/, role: "viewer", run: listDomains },
  { method: "POST", path: /^\/domains$/, role: "admin", run: addDomain },
  { method: "POST", path: /^\/domains\/([^/]+)\/verify$/, role: "admin", run: verifyDomain },
  { method: "DELETE", path: /^\/domains\/([^/]+)$/, role: "admin", run: deleteDomain },
  { method: "GET", path: /^\/integration$/, role: "viewer", run: getIntegration },
  { method: "PUT", path: /^\/integration$/, role: "admin", run: putIntegration },
  { method: "POST", path: /^\/integration\/test$/, role: "admin", run: testIntegration },
  { method: "GET", path: /^\/knowledge$/, role: "viewer", run: listKnowledge },
  { method: "POST", path: /^\/knowledge$/, role: "agent", run: createKnowledge },
  { method: "PUT", path: /^\/knowledge\/([\w-]+)$/, role: "agent", run: updateKnowledge },
  { method: "POST", path: /^\/knowledge\/([\w-]+)\/status$/, role: "admin", run: setKnowledgeStatus },
  { method: "GET", path: /^\/account$/, role: "viewer", run: account },
  { method: "PATCH", path: /^\/account$/, role: "owner", run: patchAccount },
  { method: "GET", path: /^\/onboarding$/, role: "viewer", run: onboarding },
  { method: "GET", path: /^\/audit$/, role: "admin", run: auditLog },
  { method: "POST", path: /^\/ai-check$/, role: "admin", run: aiCheckRoute, tx: false },
  { method: "GET", path: /^\/team$/, role: "admin", run: listTeam, tx: false },
  { method: "POST", path: /^\/team$/, role: "admin", run: inviteMember, tx: false },
  { method: "PATCH", path: /^\/team\/([^/]+)$/, role: "admin", run: changeRole },
  { method: "DELETE", path: /^\/team\/([^/]+)$/, role: "admin", run: removeMember },
  { method: "POST", path: /^\/domains\/([^/]+)\/check-install$/, role: "admin", run: checkInstall, tx: false },
  { method: "POST", path: /^\/domains\/([^/]+)\/approve$/, role: "admin", run: approveDomain },
];

export async function handleDashboard(req: Request, subpath: string, ctx: { waitUntil?: (p: Promise<unknown>) => void } = {}): Promise<Response> {
  for (const r of ROUTES) {
    const m = r.method === req.method ? subpath.match(r.path) : null;
    if (!m) continue;
    const acc = await requireTenant(req, r.role);
    // Staff changes are always logged; staff views at most once an hour per account (traceability without noise).
    if (acc.support && (req.method !== "GET" || (await rateLimit(`staffview:${acc.userId}:${acc.tenantId}`, 1, 3600))))
      await withTenant(acc.tenantId, (tx) => audit(tx, acc.tenantId, acc.userId, req.method === "GET" ? "staff.viewed" : "staff.changed", "route", `${req.method} ${subpath}`));
    const out = r.tx === false ? await r.run(req, acc, null as never, m.slice(1)) : await withTenant(acc.tenantId, (tx) => r.run(req, acc, tx, m.slice(1)));
    if (/\/retry$|\/integration\/test$/.test(subpath)) ctx.waitUntil?.(processOutbox({ tenantId: acc.tenantId }).catch(() => {}));
    return out instanceof Response ? out : json(out);
  }
  throw new HttpError(404, "not_found");
}


/**
 * Utilmo CRM connector — inbound webhook, implemented from Utilmo's developer documentation
 * (app.utilmo.com/docs/webhooks): `https://app.utilmo.com/webhook/<token>`, GET or POST form-encoded, 24 documented
 * standard fields, response text "Lead Created: <id>" or "Lead already exists: <id>" (matched by e-mail or phone in the
 * same broker account). Nothing beyond that documentation is assumed: custom-field payload structure, HTTP statuses,
 * rate limits and retry behaviour are not specified by Utilmo, so custom fields are not sent (details go in `meta` and
 * `message`) and errors are mapped conservatively.
 */
import type { CrmAdapter, CrmContactInput, CrmResult } from "./types";

const BASE = "https://app.utilmo.com/webhook/";
const TOKEN = /^[A-Za-z0-9_-]{8,64}$/;

export interface UtilmoSettings {
  actionPlan?: string;       // CSV of numeric action-plan IDs (agent's own active plans) — sent once, with the first delivery
  funnelId?: string;         // automated e-mail campaign — only when marketing permission was given
  smsFunnelId?: string;      // automated SMS campaign — only when marketing permission was given
  notify?: boolean;          // noty: notify the agent (default yes)
  types?: Partial<Record<string, string>>; // our intent → Utilmo lead type (name or numeric ID)
  source?: string;           // lead source label (default "Assistant IA")
}

/** Accepts the full webhook URL copied from Utilmo, or just its token. Any other host is refused. */
export function parseWebhookToken(input: string): string | null {
  const s = input.trim();
  if (TOKEN.test(s)) return s;
  try {
    const u = new URL(s);
    const m = u.pathname.match(/^\/webhook\/([A-Za-z0-9_-]{8,64})\/?$/);
    return u.protocol === "https:" && u.hostname === "app.utilmo.com" && m ? m[1] : null;
  } catch { return null; }
}

type Fetch = (url: string, init: RequestInit) => Promise<{ status: number; text(): Promise<string>; headers: { get(n: string): string | null } }>;
let fetchImpl: Fetch = (u, i) => fetch(u, i);
/** Tests only. */
export function setUtilmoFetch(f: Fetch | null) { fetchImpl = f ?? ((u, i) => fetch(u, i)); }

async function call(url: string, init: RequestInit, timeoutMs = 10_000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { const r = await fetchImpl(url, { ...init, signal: ctl.signal }); return { status: r.status, body: (await r.text()).slice(0, 2000), retryAfter: r.headers.get("retry-after") }; }
  finally { clearTimeout(t); }
}
function httpError(status: number, retryAfter: string | null): CrmResult<never> {
  if (status === 429) return { ok: false, category: "rate_limited", retryAfterSec: Number(retryAfter) || undefined };
  if (status >= 500) return { ok: false, category: "transient" };
  if (status === 401 || status === 403 || status === 404) return { ok: false, category: "auth" };
  return { ok: false, category: "validation" };
}

/** Splits "(app. 402)" off a verified address, as Utilmo has a separate `apartment` field. */
function splitUnit(address: string): { address: string; apartment: string | null } {
  const m = address.match(/^(.*?)\s*\((?:app\.|apt|unit[ée]?)\s*([^)]+)\)\s*$/i);
  return m ? { address: m[1], apartment: m[2] } : { address, apartment: null };
}

export function buildWebhookForm(input: CrmContactInput, idempotencyKey: string, s: UtilmoSettings): URLSearchParams {
  const f = new URLSearchParams();
  const set = (k: string, v: string | null | undefined) => { if (v !== null && v !== undefined && String(v).trim() !== "") f.set(k, String(v).slice(0, 1000)); };
  const parts = input.name.trim().split(/\s+/);
  set("name", input.name);
  set("fname", parts[0]);
  if (parts.length > 1) set("lname", parts.slice(1).join(" "));
  set("email", input.email);
  set("phone", input.phone);
  set("lang", input.language === "en" ? "e" : "f");
  set("status", "1");                                        // 1 = lead
  set("source", s.source || "Assistant IA");
  set("noty", s.notify === false ? "0" : "1");
  const intent = (input.intents ?? []).find((i) => s.types?.[i]);
  if (intent) set("type", s.types![intent]);
  set("tags", input.tags.join(","));
  set("message", input.note);
  const consent = input.language === "en"
    ? `Permission to be contacted: yes (notice ${input.consent.noticeVersion}, ${input.consent.recordedAt}). Marketing: ${input.consent.marketing ? "yes" : "no"}.`
    : `Permission d’être contacté : oui (avis ${input.consent.noticeVersion}, ${input.consent.recordedAt}). Marketing : ${input.consent.marketing ? "oui" : "non"}.`;
  set("comment", [consent, input.sourceUrl ? (input.language === "en" ? `Page: ${input.sourceUrl}` : `Page : ${input.sourceUrl}`) : null].filter(Boolean).join(" "));
  const p = input.project ?? {};
  if (typeof p.sell_location === "string") { const a = splitUnit(p.sell_location); set("address", a.address); set("apartment", a.apartment); }
  if (typeof p.listing_ref === "string") {
    const mls = p.listing_ref.match(/^centris:(\d{6,10})$/);
    if (mls) set("property_mls", mls[1]); else set("property_address", p.listing_ref);
  }
  if (input.firstDelivery) {
    if (s.actionPlan && /^\d+(,\d+)*$/.test(s.actionPlan)) set("action_plan", s.actionPlan);
    if (input.consent.marketing) {
      if (s.funnelId && /^\d+$/.test(s.funnelId)) set("funnel_id", s.funnelId);
      if (s.smsFunnelId && /^\d+$/.test(s.smsFunnelId)) set("sms_funnel_id", s.smsFunnelId);
    }
  }
  set("meta", JSON.stringify({ source: "utilmo-ai-assistant", idempotency_key: idempotencyKey, intents: input.intents ?? [], project: p, consent: input.consent, page: input.sourceUrl }));
  return f;
}

export class UtilmoCrmAdapter implements CrmAdapter {
  readonly provider = "utilmo";
  // The webhook matches an existing lead by e-mail or phone, so a repeated delivery does not create a duplicate.
  // Automations are requested in the same call (action_plan / funnels), on the first delivery only.
  readonly capabilities = { idempotentUpsert: true, tags: false, pipelines: false, workflows: false, welcomeOnUpsert: true };
  constructor(private token: string, private settings: UtilmoSettings = {}) {}

  /** Calls the webhook with no lead data: Utilmo answers with the agent id and "Empty Lead" and creates nothing. */
  async testConnection(): Promise<CrmResult<{ account: string }>> {
    try {
      const r = await call(BASE + this.token, { method: "GET" });
      if (r.status >= 400) return httpError(r.status, r.retryAfter);
      if (r.body.includes(this.token) && /Empty Lead/i.test(r.body)) return { ok: true, value: { account: `webhook …${this.token.slice(-4)}` } };
      return { ok: false, category: "auth" };
    } catch (e) { return { ok: false, category: (e as Error).name === "AbortError" ? "timeout" : "transient" }; }
  }

  async findContact(): Promise<CrmResult<{ ids: string[] }>> { return { ok: false, category: "not_implemented" }; } // not offered by the webhook; not needed (idempotent)

  async upsertContact(input: CrmContactInput, idempotencyKey: string): Promise<CrmResult<{ id: string; created: boolean }>> {
    try {
      const r = await call(BASE + this.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: buildWebhookForm(input, idempotencyKey, this.settings).toString() });
      if (r.status >= 400) return httpError(r.status, r.retryAfter);
      const created = r.body.match(/Lead Created:\s*(\d+)/i), existing = r.body.match(/Lead already exists:\s*(\d+)/i);
      if (created) return { ok: true, value: { id: `utilmo:${created[1]}`, created: true } };
      if (existing) return { ok: true, value: { id: `utilmo:${existing[1]}`, created: false } };
      return { ok: false, category: "validation" }; // e.g. "Empty Lead"
    } catch (e) { return { ok: false, category: (e as Error).name === "AbortError" ? "timeout" : "transient" }; }
  }

  async applyTags(): Promise<CrmResult<true>> { return { ok: true, value: true }; }       // tags are sent with the lead
  async triggerWorkflow(): Promise<CrmResult<true>> { return { ok: true, value: true }; } // automations are sent with the first delivery
}

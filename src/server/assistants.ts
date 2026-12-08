import { isUuid, many, one, service, withTenant } from "./db";
import { env, isDevMode } from "./env";
import type { AreaNote, BrokerContext, Intent, Partner } from "../core/types";

export interface Theme {
  assistantName: string; primaryColor: string; accentColor: string; textColor: string; backgroundColor: string;
  logoUrl: string; avatarUrl: string; launcherLabelFr: string; launcherLabelEn: string; position: "right" | "left"; radius: number;
}
export const DEFAULT_THEME: Theme = {
  assistantName: "Assistant", primaryColor: "#4c2b7b", accentColor: "#f47421", textColor: "#1d2124", backgroundColor: "#ffffff",
  logoUrl: "", avatarUrl: "", launcherLabelFr: "Une question ?", launcherLabelEn: "Questions?", position: "right", radius: 18,
};

export interface AssistantCtx {
  id: string; tenantId: string; publicId: string; status: string; tenantStatus: string; isDemo: boolean;
  theme: Theme; welcome: { fr: string; en: string }; broker: BrokerContext; verifiedHosts: string[]; allHosts: string[]; locale: "fr" | "en";
}

const cache = new Map<string, { at: number; v: AssistantCtx | null }>();
export function invalidateAssistants() { cache.clear(); }

/** Service-context lookup by public ID (the only cross-tenant read on the public path). */
export async function resolveAssistant(publicId: string): Promise<AssistantCtx | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(publicId)) return null;
  const c = cache.get(publicId);
  if (c && Date.now() - c.at < 15_000) return c.v;
  const row = await one<{ id: string; tenant_id: string; status: string; tenant_status: string; is_demo: boolean; locale: "fr" | "en" }>(service(),
    `SELECT a.id, a.tenant_id, a.status, t.status AS tenant_status, t.is_demo, t.locale FROM assistants a JOIN tenants t ON t.id = a.tenant_id WHERE a.public_id = $1`, [publicId]);
  const v = row ? await loadAssistantForTenant(row.tenant_id) : null;
  cache.set(publicId, { at: Date.now(), v });
  return v;
}

/** Tenant-scoped load (RLS) used by the dashboard and by resolveAssistant. */
export async function loadAssistantForTenant(tenantId: string): Promise<AssistantCtx | null> {
  if (!isUuid(tenantId)) return null;
  return withTenant(tenantId, async (tx) => {
    const a = await one<{ id: string; public_id: string; status: string; theme_json: Partial<Theme>; welcome_fr: string; welcome_en: string; enabled_intents: Intent[]; notice_version: string; tenant_status: string; is_demo: boolean; locale: "fr" | "en"; ai_mode: "guided" | "smart" }>(tx,
      `SELECT a.*, t.status AS tenant_status, t.is_demo, t.locale FROM assistants a JOIN tenants t ON t.id = a.tenant_id`);
    if (!a) return null;
    const p = await one<{ name: string; agency: string; areas: string[]; public_email: string | null; public_phone: string | null; website: string | null; privacy_url: string | null; booking_url: string | null;
      commission_fr: string; commission_en: string; partners_json: Partner[]; area_notes_json: AreaNote[] }>(tx, `SELECT * FROM broker_profiles`);
    const d = await many<{ hostname: string; verified_at: string | null }>(tx, `SELECT hostname, verified_at FROM domains`);
    return {
      id: a.id, tenantId, publicId: a.public_id, status: a.status, tenantStatus: a.tenant_status, isDemo: a.is_demo, locale: a.locale,
      theme: { ...DEFAULT_THEME, ...a.theme_json }, welcome: { fr: a.welcome_fr, en: a.welcome_en },
      broker: { name: p?.name ?? "", agency: p?.agency ?? "", areas: p?.areas ?? [], publicEmail: p?.public_email, publicPhone: p?.public_phone, website: p?.website, privacyUrl: p?.privacy_url, bookingUrl: p?.booking_url, enabledIntents: a.enabled_intents, noticeVersion: a.notice_version,
        commission: { fr: p?.commission_fr ?? "", en: p?.commission_en ?? "" }, partners: p?.partners_json ?? [], areaNotes: p?.area_notes_json ?? [], aiMode: a.ai_mode ?? "guided" },
      verifiedHosts: d.filter((x) => x.verified_at).map((x) => x.hostname), allHosts: d.map((x) => x.hostname),
    };
  });
}

export function hostAllowed(a: AssistantCtx, hostOrigin: string | null, selfHost: string | null): boolean {
  if (!hostOrigin) return false;
  let host: string;
  try { host = new URL(hostOrigin).hostname.toLowerCase(); } catch { return false; }
  if (selfHost && host === selfHost.split(":")[0]) return true; // dashboard preview / test page on this deployment
  const requireVerified = env("REQUIRE_DOMAIN_VERIFICATION") !== "false";
  const list = requireVerified ? a.verifiedHosts : a.allHosts;
  if (list.some((h) => host === h || host === "www." + h)) return true;
  return (isDevMode() || env("ALLOW_LOCALHOST_ORIGINS") === "true") && (host === "localhost" || host === "127.0.0.1");
}

export function frameAncestors(a: AssistantCtx): string {
  const requireVerified = env("REQUIRE_DOMAIN_VERIFICATION") !== "false";
  const hosts = (requireVerified ? a.verifiedHosts : a.allHosts).flatMap((h) => [`https://${h}`, `https://www.${h}`]);
  const local = isDevMode() || env("ALLOW_LOCALHOST_ORIGINS") === "true" ? ["http://localhost:*", "http://127.0.0.1:*"] : [];
  return ["'self'", ...hosts, ...local].join(" ");
}

import { FIELD_LABELS, INTENT_LABELS } from "../core/replies";
import type { CrmContactInput } from "./types";
import type { UtilmoSettings } from "./utilmo";

export interface CrmMapping {
  customFields: Partial<Record<string, string>>;   // internal field → provider custom field key
  tagPrefix: string;
  workflow: string;
  utilmo?: UtilmoSettings;
}
export const DEFAULT_MAPPING: CrmMapping = {
  customFields: { area: "city", sell_location: "address", property_type: "property_type", budget: "budget", timeline: "timeline", preapproval: "preapproval", must_sell_first: "property_to_sell", listing_ref: "listing_reference", first_time: "first_time_buyer", invest_goal: "investment_goal", commercial_use: "commercial_use", occupancy: "occupancy" },
  tagPrefix: "utilmo-ai",
  workflow: "utilmo-ai-new-lead",
};

/** Remove query strings and fragments (they can carry tokens or personal data). */
export function sanitizeUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? `${x.origin}${x.pathname}`.slice(0, 300) : null; } catch { return null; } // only web URLs; origin is "null" for other schemes
}

export interface LeadForCrm {
  name: string; normalized_email: string | null; normalized_phone: string | null; language: "fr" | "en"; intents: string[];
  project_json: Record<string, string | number | null>; summary: string; priority: boolean; qualification_status: string; source_path: string | null;
}

export function toCrmInput(lead: LeadForCrm, consent: CrmContactInput["consent"], mapping: CrmMapping = DEFAULT_MAPPING): CrmContactInput {
  const customFields: Record<string, string | number | null> = {};
  for (const [k, target] of Object.entries(mapping.customFields)) if (target && lead.project_json[k] !== undefined) customFields[target] = lead.project_json[k];
  const tags = [...lead.intents.filter((i) => i !== "general").map((i) => `${mapping.tagPrefix}:${i}`), `${mapping.tagPrefix}:${lead.qualification_status}`, ...(lead.priority ? [`${mapping.tagPrefix}:priority`] : [])];
  return {
    name: lead.name, email: lead.normalized_email, phone: lead.normalized_phone, language: lead.language, tags, customFields,
    note: lead.summary, source: "Utilmo AI", sourceUrl: sanitizeUrl(lead.source_path), consent,
    intents: lead.intents.filter((i) => i !== "general"), project: Object.fromEntries(Object.entries(lead.project_json).filter(([k]) => !k.endsWith("_verified"))),
  };
}

const VALUE_LABELS: Record<string, { fr: string; en: string }> = {
  "0-3m": { fr: "moins de 3 mois", en: "under 3 months" }, "3-6m": { fr: "3 à 6 mois", en: "3–6 months" }, "6-12m": { fr: "6 à 12 mois", en: "6–12 months" },
  "12m+": { fr: "plus de 12 mois", en: "over 12 months" }, asap: { fr: "dès que possible", en: "as soon as possible" }, exploring: { fr: "en réflexion", en: "just exploring" },
  condo: { fr: "condo", en: "condo" }, plex: { fr: "plex", en: "plex" }, house: { fr: "maison", en: "house" }, chalet: { fr: "chalet", en: "cottage" }, land: { fr: "terrain", en: "land" }, commercial: { fr: "commercial", en: "commercial" },
  weekday: { fr: "en semaine (jour)", en: "weekdays (daytime)" }, evening: { fr: "en soirée", en: "evenings" }, weekend: { fr: "la fin de semaine", en: "weekends" }, flexible: { fr: "flexible", en: "flexible" },
  duplex: { fr: "duplex", en: "duplex" }, triplex: { fr: "triplex", en: "triplex" }, plex4_6: { fr: "4 à 6 logements", en: "4–6 units" }, plex7: { fr: "7 logements et +", en: "7+ units" }, mixed: { fr: "immeuble mixte", en: "mixed-use" }, particular: { fr: "particulière", en: "more particular" }, simple: { fr: "plutôt simple", en: "fairly simple" }, unsure: { fr: "ne sait pas", en: "not sure" }, income: { fr: "revenus de location", en: "rental income" }, growth: { fr: "plus-value à long terme", en: "long-term growth" }, owner_occupied: { fr: "habiter un logement", en: "live in one unit" }, flip: { fr: "rénover et revendre", en: "renovate and resell" }, office: { fr: "bureaux", en: "office" }, retail: { fr: "commerce de détail", en: "retail" }, industrial: { fr: "industriel", en: "industrial" }, restaurant: { fr: "restaurant", en: "restaurant" }, owner: { fr: "habitée par le propriétaire", en: "owner-occupied" }, tenant: { fr: "louée", en: "rented" }, vacant: { fr: "vacante", en: "vacant" },
  yes: { fr: "oui", en: "yes" }, no: { fr: "non", en: "no" }, in_progress: { fr: "en cours", en: "in progress" },
};
/** Human-readable value for the CRM note (codes stay in the structured custom fields). */
export function valueLabel(k: string, v: string | number, lang: "fr" | "en"): string {
  if (k === "budget") return Number(v).toLocaleString(lang === "fr" ? "fr-CA" : "en-CA") + " $";
  if (k === "bedrooms" && Number(v) >= 5) return "5+";
  const s = String(v);
  if (s.startsWith("season:")) return (lang === "fr" ? "saison : " : "season: ") + s.slice(7);
  return VALUE_LABELS[s]?.[lang] ?? s;
}

export function summarize(intents: string[], project: Record<string, string | number | null>, lang: "fr" | "en"): string {
  const verifiedTag = lang === "fr" ? " (adresse vérifiée — Adresses Québec)" : " (verified address — Adresses Québec)";
  const parts = Object.entries(project).filter(([k, v]) => v !== null && v !== undefined && !k.endsWith("_verified")).map(([k, v]) => `${FIELD_LABELS[k as keyof typeof FIELD_LABELS]?.[lang] ?? k}${lang === "fr" ? " : " : ": "}${valueLabel(k, v as string | number, lang)}${project[`${k}_verified`] ? verifiedTag : ""}`);
  const head = intents.map((i) => INTENT_LABELS[i as keyof typeof INTENT_LABELS]?.[lang] ?? i).join(" + ");
  return [head, ...parts].join(" · ").slice(0, 1000);
}

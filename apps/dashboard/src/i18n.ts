export type Lang = "fr" | "en";
let lang: Lang = (localStorage.getItem("ra-lang") as Lang) || (navigator.language.startsWith("en") ? "en" : "fr");
export const getLang = () => lang;
export function setLang(l: Lang) { lang = l; localStorage.setItem("ra-lang", l); location.reload(); }
/** Bilingual string: French first (primary market), English second. */
export const L = (fr: string, en: string) => (lang === "en" ? en : fr);
export const locale = () => (lang === "en" ? "en-CA" : "fr-CA");

export const INTENT_LABEL: Record<string, [string, string]> = {
  buyer: ["Achat", "Buying"], seller: ["Vente", "Selling"], investor: ["Investissement", "Investing"], valuation: ["Évaluation", "Valuation"],
  visit: ["Visite", "Visit"], rental: ["Location", "Rental"], talk_to_broker: ["Parler au courtier", "Talk to broker"], general: ["Question générale", "General question"],
};
export const intentLabel = (i: string) => { const x = INTENT_LABEL[i]; return x ? L(x[0], x[1]) : i; };
export const FIELD_LABEL: Record<string, [string, string]> = {
  name: ["Nom", "Name"], email: ["Courriel", "E-mail"], phone: ["Téléphone", "Phone"], preferred_channel: ["Canal préféré", "Preferred channel"], area: ["Secteur", "Area"],
  sell_location: ["Propriété à vendre", "Property to sell"], property_type: ["Type de propriété", "Property type"], budget: ["Budget", "Budget"], timeline: ["Échéancier", "Timeline"],
  preapproval: ["Préapprobation", "Pre-approval"], first_time: ["Premier achat", "First purchase"], financing_profile: ["Financement", "Financing"], invest_goal: ["Objectif", "Goal"],
  commercial_use: ["Usage commercial", "Commercial use"], occupancy: ["Occupation", "Occupancy"], listed_elsewhere: ["Inscrite ailleurs", "Listed elsewhere"], must_sell_first: ["Doit vendre d’abord", "Must sell first"], listing_ref: ["Propriété (inscription)", "Listing"], bedrooms: ["Chambres", "Bedrooms"], visit_timing: ["Disponibilités visite", "Visit timing"],
};
export const fieldLabel = (k: string) => { const x = FIELD_LABEL[k]; return x ? L(x[0], x[1]) : k; };

const VALUES: Record<string, [string, string]> = {
  "0-3m": ["moins de 3 mois", "under 3 months"], "3-6m": ["3 à 6 mois", "3–6 months"], "6-12m": ["6 à 12 mois", "6–12 months"], "12m+": ["plus de 12 mois", "over 12 months"],
  asap: ["dès que possible", "as soon as possible"], exploring: ["en réflexion", "just exploring"], house: ["maison", "house"], chalet: ["chalet", "cottage"], land: ["terrain", "land"],
  weekday: ["en semaine (jour)", "weekdays (daytime)"], evening: ["en soirée", "evenings"], weekend: ["la fin de semaine", "weekends"], flexible: ["flexible", "flexible"],
  duplex: ["duplex", "duplex"], triplex: ["triplex", "triplex"], plex4_6: ["4 à 6 logements", "4–6 units"], plex7: ["7 logements et +", "7+ units"], mixed: ["immeuble mixte", "mixed-use"], particular: ["particulière", "more particular"], simple: ["plutôt simple", "fairly simple"], unsure: ["ne sait pas", "not sure"], income: ["revenus de location", "rental income"], growth: ["plus-value à long terme", "long-term growth"], owner_occupied: ["habiter un logement", "live in one unit"], flip: ["rénover et revendre", "renovate and resell"], office: ["bureaux", "office"], retail: ["commerce de détail", "retail"], industrial: ["industriel", "industrial"], restaurant: ["restaurant", "restaurant"], owner: ["habitée par le propriétaire", "owner-occupied"], tenant: ["louée", "rented"], vacant: ["vacante", "vacant"],
  yes: ["oui", "yes"], no: ["non", "no"], in_progress: ["en cours", "in progress"], email: ["courriel", "e-mail"], phone: ["téléphone", "phone"], sms: ["texto", "text"],
};
export function valueLabel(k: string, v: unknown): string {
  if (k === "budget" && v !== null && v !== "" && !isNaN(Number(v))) return Number(v).toLocaleString(locale()) + " $";
  if (k === "bedrooms" && Number(v) >= 5) return "5+";
  const s = String(v);
  if (s.startsWith("season:")) return L("saison : ", "season: ") + s.slice(7);
  const x = VALUES[s]; return x ? L(x[0], x[1]) : s;
}

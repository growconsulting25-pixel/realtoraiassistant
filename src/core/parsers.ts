/**
 * Deterministic parsers for Québec real-estate conversations (FR/EN).
 * Every parser returns the verbatim evidence it matched so provenance can be audited.
 */
import { findPhoneNumbersInText, parsePhoneNumberFromString } from "libphonenumber-js";
import type { Lang } from "./types";

export interface Parsed<T> { value: T; evidence: string }

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const NBSP = /[  ]/g;

// ---------------------------------------------------------------- contact
export function normalizeEmail(email: string): string | null {
  const e = email.trim().toLowerCase();
  if (e.length > 254 || e.includes("..")) return null;
  return /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,24}$/.test(e) ? e : null;
}
export function normalizePhone(raw: string): string | null {
  const p = parsePhoneNumberFromString(raw, "CA");
  return p && p.isValid() ? p.number : null;
}
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g;

export function parseEmail(text: string): Parsed<string> | null {
  for (const m of text.match(EMAIL_RE) ?? []) { const e = normalizeEmail(m); if (e) return { value: e, evidence: m }; }
  return null;
}
export function parsePhone(text: string): Parsed<string> | null {
  const t = text.replace(EMAIL_RE, " ");
  for (const m of findPhoneNumbersInText(t, "CA")) if (m.number.isValid()) return { value: m.number.number, evidence: t.slice(m.startsAt, m.endsAt) };
  return null;
}
/** Something that looks like an attempt to give an e-mail or phone, but is invalid (test C11). */
export function invalidContactAttempt(text: string): "email" | "phone" | null {
  if (/@/.test(text) && !parseEmail(text)) return "email";
  const digits = text.replace(EMAIL_RE, " ").match(/\+?\d[\d\s().-]{5,}\d/g) ?? [];
  if (digits.some((d) => d.replace(/\D/g, "").length >= 7) && !parsePhone(text) && !/\$|k\b|000/.test(text)) return "phone";
  return null;
}

// ---------------------------------------------------------------- name
const NAME_PREFIX = /(?:je m'appelle|je m’appelle|mon nom est|mon nom c'est|moi c'est|c'est|my name is|i am|i'm|this is|name's)\s+/iu;
const NAME_TOKEN = /^[\p{Lu}][\p{L}'’-]{0,30}$/u;
const NOT_NAMES = new Set(["courtier", "broker", "agent", "acheteur", "vendeur", "buyer", "seller", "looking", "interested", "intéressé", "intéressée", "pas", "not", "ok", "oui", "non", "yes", "no", "merci", "thanks", "bonjour", "hello", "hi", "salut", "condo", "maison", "house", "laval", "montréal", "montreal"]);

export function parseName(text: string, pendingName: boolean): Parsed<string> | null {
  const p = text.match(NAME_PREFIX);
  let candidate: string | null = null;
  if (p && p.index !== undefined) candidate = text.slice(p.index + p[0].length).split(/[,.;!?\n]| et | and /)[0].trim();
  else if (pendingName) candidate = text.trim().replace(/[.!]+$/, "");
  if (!candidate) return null;
  const words = candidate.split(/\s+/).slice(0, 4);
  if (!words.length || words.length > 4 && !p) return null;
  // When answering the name question, accept lower-case names but normalise capitalisation.
  const fixed = words.map((w) => (pendingName && /^[\p{Ll}]/u.test(w) ? w[0].toUpperCase() + w.slice(1) : w));
  if (!fixed.every((w) => NAME_TOKEN.test(w) && !NOT_NAMES.has(w.toLowerCase()))) return null;
  if (pendingName && !p && words.length > 3) return null;
  return { value: fixed.join(" ").slice(0, 80), evidence: words.join(" ") };
}

// ---------------------------------------------------------------- budget
function toNumber(raw: string, unit?: string): number | null {
  const n = Number(raw.replace(NBSP, " ").replace(/\s/g, "").replace(/,(\d{3})(?!\d)/g, "$1").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  const u = (unit ?? "").toLowerCase();
  if (/^(k|mille|000)$/.test(u)) return Math.round(n * 1000);
  if (/^(m|million|millions|m\$)$/.test(u)) return Math.round(n * 1_000_000);
  return Math.round(n);
}
const NUM = String.raw`(\d{1,3}(?:[   ,.]\d{3})+|\d+(?:[.,]\d+)?)`;
const MONEY_RE = new RegExp(String.raw`(?:\$\s*${NUM}\s*(k|m|million|millions|mille)?|${NUM}\s*(k|m|million|millions|mille)?\s*(?:\$|dollars?|cad)|${NUM}\s*(k|million|millions|mille)\b)`, "gi");

/** Budget in whole CAD. Bare numbers count only when the visitor is answering the budget question. */
export function parseBudget(text: string, pendingBudget: boolean): Parsed<number> | null {
  const t = text.replace(NBSP, " ");
  const found: { n: number; ev: string }[] = [];
  for (const m of t.matchAll(MONEY_RE)) {
    const n = m[1] ? toNumber(m[1], m[2]) : m[3] ? toNumber(m[3], m[4]) : toNumber(m[5], m[6]);
    if (n !== null) found.push({ n, ev: m[0].trim() });
  }
  if (!found.length && pendingBudget) {
    const m = t.match(new RegExp(NUM + String.raw`\s*(k|m|million|mille)?`, "i"));
    if (m) { const n = toNumber(m[1], m[2]); if (n !== null) found.push({ n: n < 10_000 && !m[2] ? n * 1000 : n, ev: m[0].trim() }); }
  }
  const valid = found.filter((f) => f.n >= 20_000 && f.n <= 50_000_000);
  if (!valid.length) return null;
  const best = valid.reduce((a, b) => (b.n > a.n ? b : a)); // a range keeps its upper bound
  return { value: best.n, evidence: best.ev };
}

// ---------------------------------------------------------------- timeline
const ASAP = /(maintenant|tout de suite|d[eè]s que possible|rapidement|imm[ée]diatement|urgent|ce mois-ci|right away|as soon as possible|\basap\b|immediately|this month|now)/i;
const EXPLORING = /(pas press[ée]|aucune urgence|je regarde|juste curieu|no rush|just looking|just browsing|not in a hurry)/i;
const DURATION = /(?:dans|d'ici|d’ici|sous|within|in|next|over the next|au cours des)\s+(?:les\s+|the\s+)?(\d{1,2}|un|une|deux|trois|quatre|six|douze|one|two|three|four|six|twelve)\s*(?:à|-|to)?\s*(\d{1,2})?\s*(mois|months?|semaines?|weeks?|ans?|ann[ée]es?|years?)/i;
const SEASON = /(?:au |cet |à l'|ce |this |next |in the |l'|le )?(printemps|[ée]t[ée]|automne|hiver|spring|summer|fall|autumn|winter)(?: prochain| next)?/i;
const NEXT_YEAR = /(l'an prochain|l’an prochain|l'ann[ée]e prochaine|next year)/i;
const WORDS: Record<string, number> = { un: 1, une: 1, one: 1, deux: 2, two: 2, trois: 3, three: 3, quatre: 4, four: 4, six: 6, douze: 12, twelve: 12 };

export function bucketMonths(m: number): string {
  return m <= 3 ? "0-3m" : m <= 6 ? "3-6m" : m <= 12 ? "6-12m" : "12m+";
}
export function parseTimeline(text: string): Parsed<string> | null {
  let m = text.match(DURATION);
  if (m) {
    const a = WORDS[m[1].toLowerCase()] ?? Number(m[1]); const b = m[2] ? Number(m[2]) : a;
    const unit = m[3].toLowerCase();
    const months = /^(semaine|week)/.test(unit) ? Math.ceil(b / 4) : /^(an|ann|year)/.test(unit) ? b * 12 : b;
    return { value: bucketMonths(months), evidence: m[0] };
  }
  if ((m = text.match(ASAP))) return { value: "asap", evidence: m[0] };
  if ((m = text.match(NEXT_YEAR))) return { value: "6-12m", evidence: m[0] };
  if ((m = text.match(SEASON))) return { value: `season:${fold(m[1])}`, evidence: m[0].trim() };
  if ((m = text.match(EXPLORING))) return { value: "exploring", evidence: m[0] };
  return null;
}

// ---------------------------------------------------------------- property type
const TYPES: [RegExp, string][] = [
  [/\b(condos?|copropri[ée]t[ée]s?|appartements?|apparts?|apartments?|lofts?)\b/i, "condo"],
  [/\b(duplex|triplex|quadruplex|quintuplex|plex|multiplex|multilogements?|multi-logements?|immeubles? (?:à|a) revenus?|revenue propert(?:y|ies)|income propert(?:y|ies)|multi-?family|apartment buildings?|immeubles? locatifs?)\b/i, "plex"],
  [/\b(maisons? de ville|townhouses?|town houses?|jumel[ée]s?|semi-detached|maisons?|houses?|homes?|bungalows?|cottages?|split-level|unifamiliales?|single-family|d[ée]tach[ée]es?|detached)\b/i, "house"],
  [/\b(chalets?|r[ée]sidences? secondaires?)\b/i, "chalet"],
  [/\b(terrains?|lots?|land)\b/i, "land"],
  [/\b(commercial|commerciaux|locaux commerciaux|local commercial|bureaux|office|retail|industriel|industrial)\b/i, "commercial"],
];
export function parsePropertyType(text: string): Parsed<string> | null {
  let best: { i: number; v: string; ev: string } | null = null;
  for (const [re, v] of TYPES) { const m = text.match(re); if (m && m.index !== undefined && (!best || m.index < best.i)) best = { i: m.index, v, ev: m[0] }; }
  // "home" alone is too generic ("buy a home") unless the visitor is answering the type question.
  if (best && /^homes?$/i.test(best.ev)) return null;
  return best ? { value: best.v, evidence: best.ev } : null;
}

// ---------------------------------------------------------------- areas
/** Common Québec municipalities and Montréal boroughs (extended at runtime with the broker's own areas). */
export const QC_AREAS = [
  "Montréal", "Montreal", "Laval", "Longueuil", "Québec", "Quebec City", "Gatineau", "Sherbrooke", "Trois-Rivières", "Lévis", "Terrebonne",
  "Saint-Jérôme", "Brossard", "Repentigny", "Boucherville", "Saint-Jean-sur-Richelieu", "Blainville", "Mirabel", "Granby", "Drummondville",
  "Saint-Hyacinthe", "Châteauguay", "Mascouche", "Rimouski", "Saguenay", "Chicoutimi", "Beloeil", "Chambly", "Vaudreuil-Dorion", "Rosemère",
  "Boisbriand", "Sainte-Thérèse", "Saint-Eustache", "Sainte-Julie", "Varennes", "Candiac", "La Prairie", "Saint-Bruno-de-Montarville", "Saint-Bruno",
  "Saint-Lambert", "Magog", "Bromont", "Mont-Tremblant", "Saint-Sauveur", "Sainte-Adèle", "Joliette", "Victoriaville", "Shawinigan", "Rouyn-Noranda",
  "Val-d'Or", "Sept-Îles", "Alma", "Beauport", "Charlesbourg", "Sainte-Foy", "Cap-Rouge", "L'Ancienne-Lorette", "Saint-Augustin-de-Desmaures",
  "Plateau-Mont-Royal", "Le Plateau", "Rosemont", "Villeray", "Verdun", "Outremont", "Westmount", "Hochelaga", "Ahuntsic", "Lachine", "LaSalle",
  "Saint-Laurent", "Anjou", "Pointe-Claire", "Kirkland", "Dollard-des-Ormeaux", "Beaconsfield", "Mont-Royal", "Côte-des-Neiges", "Saint-Henri",
  "Griffintown", "Vieux-Montréal", "Old Montreal", "Rive-Sud", "South Shore", "Rive-Nord", "North Shore", "Laurentides", "Lanaudière", "Montérégie",
  "Estrie", "Eastern Townships", "Saint-Constant", "Sainte-Catherine", "Pincourt", "L'Île-Perrot", "Cowansville", "Sorel-Tracy", "Thetford Mines",
];
export function parseArea(text: string, extraAreas: string[] = [], pendingArea = false): Parsed<string> | null {
  const t = fold(text);
  const all = [...extraAreas, ...QC_AREAS].sort((a, b) => b.length - a.length);
  let best: { i: number; v: string } | null = null;
  for (const a of all) {
    const fa = fold(a).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`(^|[^a-z])${fa}($|[^a-z])`).exec(t);
    if (m && (!best || m.index < best.i)) best = { i: m.index, v: a };
  }
  if (best) {
    const start = best.i + (t[best.i] && /[^a-z]/.test(t[best.i]) ? 1 : 0);
    return { value: best.v, evidence: text.slice(start, start + best.v.length) };
  }
  const m = text.match(/(?:\b(?:à|au|aux|dans|secteur(?: de)?|région de|quartier|in|near|around)\s+)((?:[\p{Lu}][\p{L}'’.-]+)(?:[ -](?:de|du|des|la|le|sur|en|[\p{Lu}][\p{L}'’.-]+))*)/u);
  if (m && !/^(Centris|Je|I|J|Mon|Ma|Mes|My|The|Le|La|Les|Un|Une|English|French|Anglais|Français|Francais)$/u.test(m[1])) return { value: m[1], evidence: m[1] };
  if (pendingArea) {
    const s = text.trim().replace(/[.!?]+$/, "");
    if (s.length >= 2 && s.length <= 60 && s.split(/\s+/).length <= 5 && /^[\p{L}][\p{L}'’ .-]*$/u.test(s)) return { value: s, evidence: s };
  }
  return null;
}

// ---------------------------------------------------------------- seller location, listing, misc
const STREET = /\b\d{1,6}[a-z]?,?\s+(?:rue|avenue|av\.|boul\.?|boulevard|chemin|ch\.|rang|place|montée|mont[ée]e|croissant|terrasse|street|st\.?|road|rd\.?|ave\.?|drive|dr\.?|crescent|court|ct\.?|way|lane)\s+[\p{L}0-9'’. -]{2,60}/iu;
const POSTAL = /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/i;
const STREET_EN = /\b\d{1,6}[a-z]?\s+(?:[\p{Lu}0-9][\p{L}0-9'’.-]*\s+){1,4}(?:street|st\.?|road|rd\.?|avenue|ave\.?|drive|dr\.?|boulevard|blvd\.?|crescent|court|ct\.?|lane|way|place)(?=[\s,.;]|$)/iu;
export function parseAddress(text: string): Parsed<string> | null {
  const m = text.match(STREET) ?? text.match(STREET_EN) ?? text.match(POSTAL);
  if (!m) return null;
  const ev = m[0].replace(/[\s,.;]+$/, "");
  return { value: ev.slice(0, 160), evidence: ev };
}

export function parseListingRef(text: string, pendingListing: boolean): Parsed<string> | null {
  let m = text.match(/\b(?:centris|mls|n[o°]\.?|num[ée]ro|#)\s*:?\s*(\d{7,9})\b/i);
  if (m) return { value: `centris:${m[1]}`, evidence: m[0] };
  m = text.match(/https?:\/\/[^\s<>"']{4,300}/i);
  if (m) {
    try { const u = new URL(m[0]); return { value: `url:${u.origin}${u.pathname}`.slice(0, 300), evidence: m[0] }; } catch { /* ignore */ }
  }
  if (pendingListing && (m = text.match(/\b(\d{8})\b/))) return { value: `centris:${m[1]}`, evidence: m[0] };
  const a = parseAddress(text);
  if (a && pendingListing) return { value: `address:${a.value}`, evidence: a.evidence };
  return null;
}

export function parsePreapproval(text: string): Parsed<string> | null {
  const m = text.match(/(pas encore|not yet|pas de|no|non|sans|without|en cours|in progress|working on)?[^.?!]{0,20}?(pr[ée]-?approb\w*|pr[ée]-?approuv\w*|pre-?approv\w*|pre-?qualif\w*|pr[ée]qualif\w*)/i);
  if (!m) return null;
  const neg = m[1]?.toLowerCase() ?? "";
  const v = /en cours|in progress|working/.test(neg) ? "in_progress" : neg ? "no" : "yes";
  return { value: v, evidence: m[0].trim() };
}

export function parseMustSellFirst(text: string): Parsed<string> | null {
  const m = text.match(/(vendre (?:ma|mon|notre|nos) [\p{L} ]{2,30}?(?:avant|d'abord|en premier)|vendre avant d'acheter|(?:must|need|have) to sell (?:my|our) [a-z ]{2,20}?(?:first|before)|sell before (?:i |we )?buy(?:ing)?)/iu);
  return m ? { value: "yes", evidence: m[0] } : null;
}

export function parseBedrooms(text: string): Parsed<number> | null {
  const m = text.match(/\b(\d{1,2})\s*(?:chambres?|cc\b|c\.c\.|bedrooms?|beds?|br\b)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 12 ? { value: n, evidence: m[0] } : null;
}

// ---------------------------------------------------------------- conversational signals
export const SKIP_RE = /^(?:passe[rz]?|je passe|skip|pass|next|suivant|pas maintenant|not now|je pr[ée]f[èe]re ne pas(?: (?:dire|r[ée]pondre))?|prefer not(?: to say)?|i'?d rather not(?: say)?|rather not(?: say)?|je ne sais pas|je sais pas|aucune id[ée]e|not sure|no idea|i don'?t know|n\/a)\b/i;
export const CORRECTION_RE = /\b(en fait|plut[ôo]t|finalement|correction|je me suis tromp[ée]|oups|je voulais dire|actually|rather|instead|i meant|changed? my mind|j'ai chang[ée] d'id[ée]e|non,)/i;
export const DECLINE_CONTACT_RE = /(pas de coordonn[ée]es|je ne veux pas (?:donner|partager|laisser)|sans (?:donner|laisser) mes|ne me contactez pas|pas int[ée]ress[ée] [àa] [êe]tre contact|(?:don'?t|do not) (?:want to )?(?:give|share|leave) my|no contact|don'?t contact me|i'?ll pass on (?:that|contact)|anonym)/i;

const EN_WORDS = /\b(the|and|i|you|my|is|are|what|how|do|does|can|need|want|house|home|buy|sell|price|hello|hi|thanks|please|with|for|your|have|looking|would|like|in|it|of|to)\b/gi;
const FR_WORDS = /\b(le|la|les|et|je|vous|mon|ma|mes|est|sont|quoi|comment|pouvez|besoin|veux|voudrais|maison|acheter|vendre|prix|bonjour|merci|avec|pour|votre|avoir|des|un|une|du|j'ai|c'est|dans|en|de|à)\b/gi;

/** Cheap FR/EN detection; only switches language on a clear signal so short answers ("450k") keep the current one. */
export function detectLanguage(text: string, current: Lang): Lang {
  const en = (text.match(EN_WORDS) ?? []).length;
  const fr = (text.match(FR_WORDS) ?? []).length + (/[éèêàùçâîôû]/i.test(text) ? 1 : 0);
  if (Math.abs(en - fr) < 2) return current;
  return en > fr ? "en" : "fr";
}

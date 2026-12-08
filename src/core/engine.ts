/**
 * Deterministic conversation state engine (spec §4). Pure: no I/O, no clock, no randomness.
 * The server persists its output; an optional model proposal is merged only after validation.
 */
import { detectIntents, PROJECT_INTENTS } from "./intents";
import { matchFaq } from "./faq";
import { brokerAnswer, brokerTopic, listedElsewhereNotice, partnerOffer } from "./broker-answers";
import {
  CORRECTION_RE, DECLINE_CONTACT_RE, SKIP_RE, detectLanguage, invalidContactAttempt, parseAddress, parseArea, parseBedrooms,
  parseBudget, parseEmail, parseListingRef, parseMustSellFirst, parseName, parsePhone, parsePreapproval, parsePropertyType, parseTimeline,
} from "./parsers";
import { BUDGET_RANGE, choiceOptions, MSG, professionalReferral, questionFor, uiActionsFor } from "./replies";
import { ELIGIBILITY_RE, looksDiscriminatory, looksLikeInjection } from "./safety";
import { ADDRESS_FIELDS, OTHER_FIELDS } from "./types";
import type { BrokerContext, ChoiceField, ConvState, ConvStateName, FaqArticle, FieldKey, Intent, Pending, Provenance, UiAction, VisitorAction } from "./types";

export interface ValidatedProposal {
  reply: string;
  language: "fr" | "en";
  intents: Intent[];
  fields: { key: FieldKey; value: string | number; evidence: string }[];
  faqIds: string[];
  handoverReason: string | null;
}

export interface TurnInput {
  state: ConvState;
  text: string | null;            // visitor text, already redacted of sensitive identifiers
  action: VisitorAction | null;
  broker: BrokerContext;
  faqs: FaqArticle[];
  sensitiveRedacted?: boolean;
  proposal?: ValidatedProposal | null;
  /** Set by the server after confirming a picked address with Adresses Québec (never by the client). */
  addressCheck?: { field: "sell_location" | "listing_ref"; label: string } | "failed" | null;
}

export interface TurnFlags {
  injection: boolean; discrimination: boolean; invalidContact: "email" | "phone" | null; skipped: FieldKey | null;
  changed: FieldKey[]; ignoredConflicts: FieldKey[]; eligibility: boolean; staleTopic: string | null; handoverNew: boolean;
}

export interface TurnOutput { state: ConvState; reply: string; ui: UiAction[]; faqIds: string[]; flags: TurnFlags; modelAllowed: boolean; question?: string }

/** Questions per intent, in order. Core questions first; detail questions (see DETAIL) only in the guided flow. */
const ASK_LIST: Partial<Record<Intent, FieldKey[]>> = {
  visit: ["listing_ref", "visit_timing"],
  valuation: ["sell_location", "occupancy"],
  seller: ["sell_location", "timeline", "occupancy", "listed_elsewhere"],
  buyer: ["area", "property_type", "bedrooms", "budget", "timeline", "preapproval", "financing_profile", "first_time", "must_sell_first"],
  investor: ["area", "property_type", "commercial_use", "invest_goal", "budget", "timeline", "preapproval", "financing_profile"],
  rental: ["area", "bedrooms"],
};
const INTENT_ORDER: Intent[] = ["visit", "valuation", "seller", "buyer", "investor", "rental"];
/** Asked only to visitors answering question by question (never to someone who described everything in one message). */
const DETAIL = new Set<FieldKey>(["bedrooms", "preapproval", "financing_profile", "first_time", "must_sell_first", "invest_goal", "commercial_use", "occupancy", "listed_elsewhere"]);
const QUESTION_CAP = 9;

const provided = (s: ConvState, k: FieldKey) => s.fields[k]?.status === "provided";
const done = (s: ConvState, k: FieldKey) => !!s.fields[k];

/** Minimum project fields for "qualified" status (spec §4 table). Seller/valuation goal is implied by the intent itself. */
export function minimumMet(s: ConvState, intent: Intent): boolean {
  const p = (k: FieldKey) => provided(s, k);
  switch (intent) {
    case "buyer": case "investor": return p("area") && p("property_type") && (p("budget") || p("timeline"));
    case "seller": return p("sell_location") && p("timeline");
    case "valuation": return p("sell_location");
    case "visit": return p("listing_ref");
    case "rental": return p("area");
    default: return true; // handover / general / existing_client: the explicit request is enough
  }
}
export function qualification(s: ConvState): "partial" | "qualified" {
  const proj = s.intents.filter((i) => i !== "general");
  return proj.length > 0 && proj.every((i) => minimumMet(s, i)) ? "qualified" : "partial";
}
export function isPriority(s: ConvState): boolean {
  return s.handoverRequested || s.intents.includes("visit") || s.intents.includes("valuation") || s.fields.timeline?.value === "asap";
}

/**
 * Bedrooms is a detail question: asked only in the guided (question-by-question) flow and for homes, never to a
 * visitor who already described the whole project in one message (C01: no extra questions).
 */
function shouldAsk(s: ConvState, k: FieldKey): boolean {
  if (!DETAIL.has(k)) return true;
  const v = (f: FieldKey) => (s.fields[f]?.status === "provided" ? String(s.fields[f]!.value) : null);
  if (!isGuided(s)) return false;
  switch (k) {
    case "bedrooms": {
      if (s.intents.includes("rental")) return true;
      const t = s.fields.property_type;
      const answered = !!t && (t.provenance === "ui_selection" || t.provenance === "user_confirmed"); // answered our question, not volunteered
      return answered && ["condo", "house", "chalet", "plex"].includes(String(t!.value));
    }
    case "commercial_use": return v("property_type") === "commercial";
    case "invest_goal": return v("property_type") !== "commercial";
    case "financing_profile": return v("preapproval") !== null && v("preapproval") !== "yes";
    case "must_sell_first": return v("first_time") === "no";
    default: return true;
  }
}
/** The visitor is answering our questions one by one (typed or tapped), not volunteering everything at once. */
function isGuided(s: ConvState): boolean {
  return Object.entries(s.fields).some(([k, f]) => f && !["name", "email", "phone", "preferred_channel"].includes(k) && (f.provenance === "ui_selection" || f.provenance === "user_confirmed"));
}
function nextProjectField(s: ConvState): FieldKey | null {
  for (const i of INTENT_ORDER) if (s.intents.includes(i)) for (const k of ASK_LIST[i] ?? []) if (!done(s, k) && shouldAsk(s, k)) return k;
  return null;
}

/** A tapped answer is accepted only if it is one of the options offered (or a budget in the accepted range). */
export function validChoice(field: ChoiceField, value: unknown, intents: Intent[], broker: BrokerContext): string | number | null {
  if ((ADDRESS_FIELDS as readonly string[]).includes(field)) return null; // addresses are only accepted once verified by the server
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (field === "budget") { const n = Number(value); return Number.isInteger(n) && n >= BUDGET_RANGE.accept[0] && n <= BUDGET_RANGE.accept[1] ? n : null; }
  const hit = choiceOptions(field, intents, broker).find((o) => o.value === value);
  return hit ? hit.value : null;
}

export function computePending(s: ConvState): Pending {
  const hasContact = provided(s, "email") || provided(s, "phone");
  const projectIntents = s.intents.filter((i) => PROJECT_INTENTS.includes(i));
  if (s.inquiryConsent === true) return s.handoverRequested ? null : nextProjectField(s);
  if (!projectIntents.length && !s.handoverRequested) return s.intents.includes("existing_client") && !s.declinedContact ? contactStep(s, hasContact) : "intent";
  const contactPhase = s.handoverRequested || s.askedCount >= QUESTION_CAP || nextProjectField(s) === null;
  if (!contactPhase) return nextProjectField(s);
  if (s.declinedContact || s.inquiryConsent === false) return null;
  return contactStep(s, hasContact);
}
function contactStep(s: ConvState, hasContact: boolean): Pending {
  if (!provided(s, "name")) return "name";
  if (!hasContact) return "contact";
  return s.inquiryConsent === null ? "consent" : null;
}

export function computeStateName(s: ConvState): ConvStateName {
  if (s.inquiryConsent === true) return s.handoverRequested ? "handover" : s.pending ? "lead_captured" : "completed";
  if (s.pending === "consent") return "consent_pending";
  if (s.pending === "name" || s.pending === "contact") return "contact_requested";
  if (s.pending && s.pending !== "intent") return "qualifying";
  return s.intents.length ? "intent_known" : "new";
}

function clone(s: ConvState): ConvState { return JSON.parse(JSON.stringify(s)); }

function setField(s: ConvState, flags: TurnFlags, key: FieldKey, value: string | number, evidence: string, prov: Provenance, correcting: boolean) {
  const cur = s.fields[key];
  if (cur && cur.status === "provided" && cur.value === value) return;
  if (cur && cur.status === "provided" && !correcting) { flags.ignoredConflicts.push(key); return; } // never silently overwrite
  s.fields[key] = { value, status: "provided", provenance: cur?.status === "provided" ? "corrected" : prov, evidence: evidence.slice(0, 200), revision: (cur?.revision ?? 0) + 1 };
  if (!flags.changed.includes(key)) flags.changed.push(key);
}

function addIntent(s: ConvState, i: Intent, broker: BrokerContext) {
  const always: Intent[] = ["general", "existing_client", "rental", "handover"];
  if (!broker.enabledIntents.includes(i) && !always.includes(i)) return;
  if (!s.intents.includes(i)) s.intents.push(i);
  if (i === "handover") s.handoverRequested = true;
}

export function runTurn(input: TurnInput): TurnOutput {
  const s = clone(input.state);
  const text = (input.text ?? "").trim();
  const action = input.action;
  const prevPending = s.pending;
  const flags: TurnFlags = { injection: false, discrimination: false, invalidContact: null, skipped: null, changed: [], ignoredConflicts: [], eligibility: false, staleTopic: null, handoverNew: false };
  const parts: string[] = [];
  let faqIds: string[] = [];

  // 1. Language: explicit UI switch wins; otherwise follow a clear signal in the visitor's text (U08).
  if (action?.type === "set_language") s.locale = action.language;
  else if (text) s.locale = detectLanguage(text, s.locale);
  const L = s.locale;

  // 2. Hard guards: no extraction and no model call on these turns (C14, C15, S04).
  if (text && looksLikeInjection(text)) {
    flags.injection = true;
    return finish(s, prevPending, [MSG.injection[L]], [], flags, input.broker, false);
  }
  if (text && looksDiscriminatory(text)) {
    flags.discrimination = true;
    return finish(s, prevPending, [MSG.discrimination[L]], [], flags, input.broker, false);
  }
  if (input.sensitiveRedacted) parts.push(MSG.sensitive[L]);

  // 3. Intents (multiple allowed).
  const hadHandover = s.handoverRequested;
  if (action?.type === "select_intent") addIntent(s, action.intent, input.broker);
  if (text) for (const i of detectIntents(text)) addIntent(s, i, input.broker);
  for (const i of input.proposal?.intents ?? []) addIntent(s, i, input.broker);
  if (input.proposal?.handoverReason) addIntent(s, "handover", input.broker);
  flags.handoverNew = !hadHandover && s.handoverRequested;

  // 4. Skip / decline.
  const pend = s.pending;
  const isProjectPending = !!pend && !["intent", "consent", "name", "contact"].includes(pend);
  if (isProjectPending && (action?.type === "skip" || (text.length <= 40 && SKIP_RE.test(text)))) {
    const k = pend as FieldKey;
    s.fields[k] = { value: null, status: "skipped", provenance: action?.type === "skip" ? "ui_selection" : "user_confirmed", evidence: action?.type === "skip" ? "ui:skip" : text, revision: (s.fields[k]?.revision ?? 0) + 1 };
    flags.skipped = k; flags.changed.push(k);
    parts.push(MSG.skipped[L]);
  }
  if (action?.type === "answer" && (ADDRESS_FIELDS as readonly string[]).includes(action.field)) {
    const chk = input.addressCheck;
    if (chk && chk !== "failed" && chk.field === action.field) {
      setField(s, flags, chk.field, chk.label, "ui:address:adresses-quebec", "ui_selection", true);
      if (s.fields[chk.field]?.value === chk.label) s.fields[chk.field]!.verified = "adresses-quebec";
    } else parts.push(MSG.addressUnverified[L]);
  } else if (action?.type === "answer" && typeof action.value === "object" && "other" in action.value) {
    // "Autre…": free text for fields where it makes sense, with the same safety checks as a typed message.
    const raw = String(action.value.other).replace(/<[^>]*>/g, "").replace(/[{}`<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    if ((OTHER_FIELDS as readonly string[]).includes(action.field) && raw.length >= 2 && !looksLikeInjection(raw) && !looksDiscriminatory(raw)) {
      setField(s, flags, action.field, raw, raw, "user_confirmed", true);
    } else parts.push(MSG.fallbackHint[L]);
  } else if (action?.type === "answer") {
    const v = validChoice(action.field, action.value, s.intents, input.broker);
    if (v !== null) setField(s, flags, action.field, v, `ui:choice:${v}`, "ui_selection", true);
  }
  if (text && DECLINE_CONTACT_RE.test(text)) { s.declinedContact = true; parts.push(MSG.declined[L]); }
  if (text && s.declinedContact && (parseEmail(text) || parsePhone(text))) s.declinedContact = false; // volunteering details later is allowed

  // 5. Deterministic extraction (contact details are never taken from a model).
  if (text && !flags.skipped) {
    const correcting = CORRECTION_RE.test(text);
    const prov = (k: FieldKey | "contact"): Provenance => (pend === k ? "user_confirmed" : "extracted");
    const put = (k: FieldKey, v: string | number, ev: string, p: Provenance = prov(k)) => setField(s, flags, k, v, ev, p, correcting || pend === k);
    const sellerCtx = (s.intents.includes("seller") || s.intents.includes("valuation")) && !s.intents.includes("buyer") && !s.intents.includes("investor");

    const email = parseEmail(text); if (email) put("email", email.value, email.evidence, prov("contact"));
    const phone = parsePhone(text); if (phone) put("phone", phone.value, phone.evidence, prov("contact"));
    if (!email && !phone && (pend === "contact" || /@/.test(text))) flags.invalidContact = invalidContactAttempt(text);
    if (email && !phone && s.fields.preferred_channel === undefined) put("preferred_channel", "email", email.evidence);
    if (phone && !email && s.fields.preferred_channel === undefined) put("preferred_channel", "phone", phone.evidence);

    const name = parseName(text, pend === "name"); if (name && !email && !(pend === "name" && phone)) put("name", name.value, name.evidence);

    const budget = parseBudget(text, pend === "budget"); if (budget) put("budget", budget.value, budget.evidence);
    const timeline = parseTimeline(text); if (timeline) put("timeline", timeline.value, timeline.evidence);
    const type = parsePropertyType(text);
    if (type) {
      const possessive = new RegExp(`\\b(ma|mon|notre|nos|my|our)\\s+${type.evidence}`, "i").test(text);
      put(pend === "property_type" || (!sellerCtx && !possessive) ? "property_type" : "sell_property_type", type.value, type.evidence);
    }
    const listing = parseListingRef(text, pend === "listing_ref");
    if (listing && (pend === "listing_ref" || s.intents.includes("visit") || listing.value.startsWith("centris:"))) {
      put("listing_ref", listing.value, listing.evidence);
      if (!s.intents.includes("visit") && listing.value.startsWith("centris:")) addIntent(s, "visit", input.broker);
    }
    const address = parseAddress(text);
    if (address && pend !== "listing_ref" && !(listing && s.intents.includes("visit"))) put("sell_location", address.value, address.evidence);
    if (!address || pend === "area") {
      const area = parseArea(text, input.broker.areas, pend === "area" || pend === "sell_location");
      if (area && pend !== "name" && pend !== "contact" && pend !== "visit_timing") {
        put(pend === "sell_location" || (sellerCtx && pend !== "area") ? "sell_location" : "area", area.value, area.evidence);
      }
    }
    if (pend === "visit_timing" && !flags.changed.length) put("visit_timing", text.slice(0, 120), text.slice(0, 120));
    const pre = parsePreapproval(text); if (pre) put("preapproval", pre.value, pre.evidence);
    const msf = parseMustSellFirst(text);
    if (msf) { put("must_sell_first", msf.value, msf.evidence); addIntent(s, "buyer", input.broker); addIntent(s, "seller", input.broker); }
    const bare = pend === "bedrooms" ? text.match(/^\s*([1-9])\s*\+?\s*$/) : null; // « 3 » answering the bedrooms question
    const beds = parseBedrooms(text) ?? (bare ? { value: Math.min(5, Number(bare[1])), evidence: bare[0].trim() } : null);
    if (beds) put("bedrooms", beds.value, beds.evidence);

    // Validated model proposals fill gaps only; deterministic values take precedence.
    for (const f of input.proposal?.fields ?? []) if (!flags.changed.includes(f.key)) put(f.key, f.value, f.evidence, "extracted");
  }

  // A visitor describing a purchase without saying "buy" (e.g. « Condo à Laval, 450 000 $ ») is treated as a buyer (C01).
  if (!s.intents.some((i) => PROJECT_INTENTS.includes(i)) && (provided(s, "property_type") || provided(s, "budget"))) addIntent(s, "buyer", input.broker);

  // 6. Invalid contact attempt: ask for a correction and store nothing (C11).
  if (flags.invalidContact) {
    s.pending = "contact";
    s.state = computeStateName(s);
    return { state: s, reply: (flags.invalidContact === "email" ? MSG.invalidEmail : MSG.invalidPhone)[L], ui: [], faqIds, flags, modelAllowed: false };
  }

  // 7. Answer the immediate question first: approved FAQ, safe referral, or a fixed compliance notice.
  if (text) {
    const fromModel = (input.proposal?.faqIds ?? []).map((id) => input.faqs.find((a) => a.id === id && a.locale === L && a.usable)).find(Boolean);
    const bt = fromModel ? null : brokerTopic(text);
    if (bt) parts.push(brokerAnswer(bt, input.broker, L, [...input.broker.areas.filter((a) => text.toLowerCase().includes(a.toLowerCase())), s.fields.area?.value, s.fields.sell_location?.value].filter((v): v is string => typeof v === "string")));
    const m = fromModel ? { article: fromModel, staleTopic: null } : bt ? { article: null, staleTopic: null } : matchFaq(text, input.faqs, L);
    flags.eligibility = ELIGIBILITY_RE.test(text);
    if (flags.eligibility) parts.push(MSG.eligibility[L]);
    if (m.article) { parts.push(m.article.answer); faqIds = [m.article.id]; }
    else if (m.staleTopic || flags.eligibility) { flags.staleTopic = m.staleTopic; parts.push(professionalReferral(m.staleTopic ?? guessTopic(text), L)); }
    const faqTopicIds = new Set(faqIds);
    if (s.intents.includes("investor") && /(rendement|rentab|return|profit|cash|garanti|guarantee|meilleur investissement|best investment)/i.test(text) && !faqTopicIds.has("faq-022")) parts.push(MSG.investorNoGuarantee[L]);
    if (s.intents.includes("valuation") && /(combien|vaut|valeur|worth|value|price|prix)/i.test(text) && !faqTopicIds.has("faq-014")) parts.push(MSG.valuation[L]);
    if (/(disponible|toujours (?:à|a) vendre|encore (?:à|a) vendre|available|still for sale|r[ée]server|book(?:ed|ing)?\b)/i.test(text) && !faqTopicIds.has("faq-037")) parts.push(MSG.availability[L]);
  }
  const pre = s.fields.preapproval;
  if (flags.changed.includes("preapproval") && pre?.status === "provided" && pre.value !== "yes") { const o = partnerOffer(input.broker, "mortgage", L); if (o) parts.push(o); }
  if (flags.changed.includes("listed_elsewhere") && s.fields.listed_elsewhere?.value === "yes") parts.push(listedElsewhereNotice(input.broker, L));
  if (flags.handoverNew) parts.unshift(L === "fr" ? "Bien sûr." : "Of course.");
  else if (!parts.length && flags.changed.length && !flags.skipped) parts.push(MSG.ack[L]);

  const nothingUnderstood = !!text && !flags.changed.length && !parts.length && s.intents.length === input.state.intents.length;
  return finish(s, prevPending, parts, faqIds, flags, input.broker, true, nothingUnderstood);
}

function guessTopic(text: string): string {
  if (/(celiapp|fhsa|\brap\b|\bhbp\b|imp[ôo]t|tax|taxe|fiscal|reer|rrsp)/i.test(text)) return "tax";
  if (/(hypoth|mortgage|pr[êe]t|financ|mise de fonds|down payment)/i.test(text)) return "financing";
  if (/(notaire|notary|garantie l[ée]gale|legal warranty|contrat|contract)/i.test(text)) return "transaction";
  if (/(locataire|tenant|bail|lease)/i.test(text)) return "rental";
  return "general";
}

function finish(s: ConvState, prevPending: Pending, parts: string[], faqIds: string[], flags: TurnFlags, broker: BrokerContext, modelAllowed: boolean, nothingUnderstood = false): TurnOutput {
  const next = computePending(s);
  if (next && next !== prevPending && !["intent", "name", "contact", "consent"].includes(next)) s.askedCount += 1;
  s.pending = next;
  s.state = computeStateName(s);
  const name = s.fields.name?.status === "provided" ? String(s.fields.name.value) : undefined;
  let q = questionFor(next, s.intents, s.locale, broker, name);
  if (!next && s.inquiryConsent === true && flags.changed.length) q = MSG.completed[s.locale];
  if (nothingUnderstood && next === prevPending) parts.push((next ? MSG.fallbackHint : MSG.noAnswer)[s.locale]);
  const reply = [...parts, q].filter(Boolean).join(" ").trim() || MSG.fallbackHint[s.locale];
  return { state: s, reply, ui: uiActionsFor(next, s.locale, broker, { allowSkip: true, intents: s.intents }), faqIds, flags, modelAllowed, question: q };
}

/** Explicit consent from the UI (never inferred from text). The server records it in `consents`. */
export function applyConsent(state: ConvState, inquiry: boolean, marketing: boolean, broker: BrokerContext): TurnOutput {
  const s = clone(state);
  s.inquiryConsent = inquiry;
  s.marketingConsent = inquiry ? marketing : false;
  if (!inquiry) {
    // Data minimisation: contact details are dropped from the conversation when permission is refused.
    delete s.fields.email; delete s.fields.phone; delete s.fields.preferred_channel;
  }
  const flags: TurnFlags = { injection: false, discrimination: false, invalidContact: null, skipped: null, changed: [], ignoredConflicts: [], eligibility: false, staleTopic: null, handoverNew: false };
  const out = finish(s, "consent", [(inquiry ? MSG.consentGranted : MSG.consentDenied)[s.locale]], [], flags, broker, false);
  return out;
}

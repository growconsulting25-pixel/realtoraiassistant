export type Lang = "fr" | "en";

export const INTENTS = ["buyer", "seller", "investor", "valuation", "visit", "rental", "general", "existing_client", "handover"] as const;
export type Intent = (typeof INTENTS)[number];

/** Allowlisted conversation fields (spec §4). Anything else proposed by a model is discarded. */
export const FIELD_KEYS = [
  "area", "property_type", "budget", "timeline", "preapproval", "must_sell_first", "bedrooms",
  "sell_location", "sell_property_type", "listing_ref", "visit_timing",
  "first_time", "financing_profile", "invest_goal", "commercial_use", "occupancy", "listed_elsewhere",
  "name", "email", "phone", "preferred_channel",
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

/** Fields a model may propose (contact details are deterministic-only: never inferred). */
export const MODEL_FIELD_KEYS: readonly FieldKey[] = [
  "area", "property_type", "budget", "timeline", "preapproval", "must_sell_first", "bedrooms",
  "sell_location", "sell_property_type", "listing_ref", "visit_timing", "name",
  "first_time", "financing_profile", "invest_goal", "commercial_use", "occupancy", "listed_elsewhere",
];

export type Provenance = "ui_selection" | "user_confirmed" | "extracted" | "corrected";

export interface FieldValue {
  value: string | number | null;
  status: "provided" | "skipped";
  provenance: Provenance;
  evidence: string;          // verbatim visitor text (or "ui:<action>")
  revision: number;          // increments on each accepted change
  verified?: "adresses-quebec"; // address confirmed against the official Québec address repository
}
export type Fields = Partial<Record<FieldKey, FieldValue>>;

export type ConvStateName = "new" | "intent_known" | "qualifying" | "contact_requested" | "consent_pending" | "lead_captured" | "completed" | "handover";

/** Pending question: a project/contact field, the combined contact step, the consent form, or the intent picker. */
export type Pending = FieldKey | "contact" | "consent" | "intent" | null;

export interface ConvState {
  locale: Lang;
  intents: Intent[];
  fields: Fields;
  pending: Pending;
  state: ConvStateName;
  handoverRequested: boolean;
  declinedContact: boolean;
  inquiryConsent: boolean | null;     // mirrors the latest `consents` row (server-controlled)
  marketingConsent: boolean | null;
  askedCount: number;                 // project questions asked so far (caps the questionnaire)
}

export function initialState(locale: Lang = "fr"): ConvState {
  return { locale, intents: [], fields: {}, pending: null, state: "new", handoverRequested: false, declinedContact: false, inquiryConsent: null, marketingConsent: null, askedCount: 0 };
}

export type PartnerType = "mortgage" | "notary" | "inspector" | "appraiser" | "other";
export interface Partner { type: PartnerType; name: string; company?: string; phone?: string; email?: string; url?: string }
export interface AreaNote { area: string; fr: string; en: string }

export interface BrokerContext {
  /** Broker-authored answers: commission wording, trusted partners, objective notes per area. */
  commission?: { fr: string; en: string };
  partners?: Partner[];
  areaNotes?: AreaNote[];
  aiMode?: "guided" | "smart";
  name: string;
  agency: string;
  areas: string[];
  publicEmail?: string | null;
  publicPhone?: string | null;
  website?: string | null;
  privacyUrl?: string | null;
  bookingUrl?: string | null;
  enabledIntents: Intent[];
  noticeVersion: string;
}

export interface FaqArticle {
  id: string;            // paired key (e.g. faq-028)
  locale: Lang;
  topic: string;
  question: string;
  answer: string;
  suggestedIntent?: string | null;
  regulated: boolean;
  usable: boolean;       // published and (if regulated) reviewed and not past review_due_at
}

/** UI actions returned to the widget (buttons, consent form). Rendered as inert text by the client. */
export type UiAction =
  | { type: "intent_buttons"; options: { intent: Intent; label: string }[] }
  | { type: "skip_button"; label: string }
  | { type: "consent_form"; noticeVersion: string; privacyUrl: string | null; inquiryLabel: string; marketingLabel: string; declineLabel: string; submitLabel: string }
  | { type: "contact_alternative"; email: string | null; phone: string | null }
  | { type: "choices"; field: ChoiceField; options: { value: string | number; label: string }[]; other?: { label: string; placeholder: string; submitLabel: string; suggestions?: string[] } }
  | { type: "address_picker"; field: "sell_location" | "listing_ref"; placeholder: string; unitLabel: string; source: string; typeHint: string }
  | { type: "budget_slider"; field: "budget"; min: number; max: number; step: number; initial: number; confirmLabel: string; maxLabel: string };

export type VisitorAction =
  | { type: "select_intent"; intent: Intent }
  | { type: "skip" }
  | { type: "set_language"; language: Lang }
  | { type: "answer"; field: ChoiceField; value: string | number | { text: string; key: string; unit?: string } | { other: string } };

/** Questions that can be answered with a tap (buttons or slider) instead of typing. */
export const CHOICE_FIELDS = ["area", "property_type", "bedrooms", "budget", "timeline", "visit_timing", "sell_location", "listing_ref",
  "preapproval", "must_sell_first", "first_time", "financing_profile", "invest_goal", "commercial_use", "occupancy", "listed_elsewhere"] as const;
/** Fields answered with the address picker; the server confirms the address before the engine sees it. */
export const ADDRESS_FIELDS = ["sell_location", "listing_ref"] as const;
/** Questions where "Autre…" (free text) makes sense next to the buttons. */
export const OTHER_FIELDS = ["area", "property_type", "invest_goal", "commercial_use", "visit_timing"] as const;
export type ChoiceField = (typeof CHOICE_FIELDS)[number];

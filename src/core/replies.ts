import { QC_AREAS } from "./parsers";
import { CHOICE_FIELDS, OTHER_FIELDS, type BrokerContext, type ChoiceField, type FieldKey, type Intent, type Lang, type Pending, type UiAction } from "./types";

type T = Record<Lang, string>;
const t = (fr: string, en: string): T => ({ fr, en });

export const INTENT_LABELS: Record<Intent, T> = {
  buyer: t("Acheter", "Buy"), seller: t("Vendre", "Sell"), investor: t("Investir", "Invest"), valuation: t("Évaluation", "Valuation"),
  visit: t("Visite", "Visit"), handover: t("Parler au courtier", "Talk to the broker"), rental: t("Location", "Rental"),
  general: t("Question", "Question"), existing_client: t("Client existant", "Existing client"),
};
export const BUTTON_INTENTS: Intent[] = ["buyer", "seller", "investor", "valuation", "visit", "handover"];

export function questionFor(p: Pending, intents: Intent[], lang: Lang, broker: BrokerContext, name?: string): string {
  const inv = intents.includes("investor") && !intents.includes("buyer");
  const sell = (intents.includes("seller") || intents.includes("valuation")) && !intents.includes("buyer") && !intents.includes("investor");
  const who = broker.name || (lang === "fr" ? "le courtier" : "the broker");
  const q: Partial<Record<Exclude<Pending, null>, T>> = {
    intent: t("Comment puis-je vous aider avec votre projet ? Vous pouvez choisir une option ci-dessous.", "How can I help with your project? You can pick an option below."),
    area: inv ? t("Dans quel secteur souhaitez-vous investir ?", "Which area would you like to invest in?") : t("Dans quel secteur aimeriez-vous acheter ?", "Which area are you looking to buy in?"),
    property_type: inv ? t("Quel type d’immeuble vous intéresse ?", "What type of property interests you?")
      : t("Quel type de propriété recherchez-vous (condo, maison, plex…) ?", "What type of property are you looking for (condo, house, plex…)?"),
    budget: t("Quel est votre budget approximatif ?", "What is your approximate budget?"),
    bedrooms: t("Combien de chambres vous faut-il ?", "How many bedrooms do you need?"),
    preapproval: t("Avez-vous déjà une préapprobation hypothécaire ?", "Do you already have a mortgage pre-approval?"),
    financing_profile: t("Votre situation de financement est-elle plutôt simple, ou particulière (travailleur autonome, revenus variables…) ? Cela aide à vous diriger vers la bonne ressource.",
      "Is your financing situation fairly simple, or more particular (self-employed, variable income…)? It helps point you to the right resource."),
    first_time: t("S’agit-il de votre premier achat ?", "Is this your first purchase?"),
    must_sell_first: t("Devez-vous vendre une propriété avant d’acheter ?", "Do you need to sell a property before buying?"),
    invest_goal: t("Quel est votre objectif principal ?", "What is your main goal?"),
    commercial_use: t("Quel type d’usage commercial recherchez-vous ?", "What kind of commercial use are you looking for?"),
    occupancy: t("La propriété est-elle habitée par vous, louée ou vacante ?", "Is the property owner-occupied, rented or vacant?"),
    listed_elsewhere: t("Est-elle présentement inscrite avec un autre courtier ?", "Is it currently listed with another broker?"),
    timeline: sell ? t("Dans quel délai aimeriez-vous vendre ?", "When would you like to sell?") : t("Dans quel délai aimeriez-vous réaliser votre projet ?", "What is your timeline for this project?"),
    sell_location: t("Quelle est l’adresse ou le secteur de la propriété ?", "What is the address or area of the property?"),
    listing_ref: t("Quelle propriété aimeriez-vous visiter ? Le numéro Centris, le lien ou l’adresse suffit.", "Which property would you like to visit? The Centris number, link or address is enough."),
    visit_timing: t("Quels moments vous conviendraient ? Le courtier confirmera ses disponibilités.", "What times would suit you? The broker will confirm availability."),
    name: t(`Pour que ${who} puisse faire le suivi, quel est votre nom ?`, `So ${who} can follow up, what is your name?`),
    contact: name ? t(`Merci ${name}. Quel courriel ou numéro de téléphone préférez-vous ?`, `Thanks ${name}. Which email or phone number do you prefer?`)
      : t("Quel courriel ou numéro de téléphone préférez-vous ?", "Which email or phone number do you prefer?"),
    consent: t(`Avant de transmettre votre demande à ${who}, j’ai besoin de votre permission ci-dessous.`, `Before I pass your request to ${who}, I need your permission below.`),
  };
  return (p && q[p]?.[lang]) || "";
}

export const MSG = {
  ack: t("Parfait.", "Got it."),
  addressUnverified: t("Je n’ai pas pu confirmer cette adresse dans le répertoire officiel des adresses du Québec. Pouvez-vous la choisir de nouveau dans la liste, ou l’écrire ?", "I couldn’t confirm that address in Québec’s official address repository. Could you pick it again from the list, or type it?"),
  skipped: t("Pas de problème, on peut s’en passer.", "No problem, we can skip that."),
  invalidEmail: t("Ce courriel ne semble pas valide. Pouvez-vous le vérifier ?", "That email doesn’t look valid. Could you check it?"),
  invalidPhone: t("Ce numéro ne semble pas valide. Pouvez-vous le vérifier, avec l’indicatif régional ?", "That number doesn’t look valid. Could you check it, including the area code?"),
  injection: t("Je ne peux pas partager ma configuration ni des informations internes. Je peux toutefois vous aider avec votre projet immobilier.", "I can’t share my configuration or internal information. I’m happy to help with your real estate project, though."),
  discrimination: t("Je ne peux pas recommander ou exclure un secteur selon les caractéristiques des personnes qui y habitent. Je peux vous aider avec des critères objectifs : budget, type de propriété, transport, services ou proximité de vos lieux importants.",
    "I can’t recommend or exclude areas based on who lives there. I can help with objective criteria such as budget, property type, transit, services or distance to places that matter to you."),
  sensitive: t("Par sécurité, ne partagez pas ce type de renseignement ici (NAS, données bancaires ou pièces d’identité) : je l’ai masqué.", "For your security, please don’t share that kind of information here (SIN, banking or ID details): I have masked it."),
  eligibility: t("Je ne peux pas déterminer votre admissibilité.", "I can’t determine your eligibility."),
  declined: t("Aucun problème, vous pouvez continuer à poser vos questions sans laisser vos coordonnées.", "No problem, you can keep asking questions without leaving your contact details."),
  consentGranted: t("Merci. Votre demande est enregistrée; sa transmission au courtier est en cours.", "Thank you. Your request is recorded; it is being passed to the broker."),
  consentDenied: t("C’est noté : vos coordonnées ne seront pas transmises. Je reste disponible pour vos questions.", "Noted: your details won’t be passed on. I’m still here for your questions."),
  completed: t("Merci, votre demande est complète. Avez-vous d’autres questions ?", "Thanks, your request is complete. Do you have any other questions?"),
  syncedOk: t("Votre demande a bien été transmise au courtier.", "Your request has been passed to the broker."),
  syncFailed: t("La transmission automatique a échoué; vous pouvez aussi joindre le courtier directement.", "Automatic transmission failed; you can also reach the broker directly."),
  fallbackHint: t("Je n’ai pas bien saisi. Pouvez-vous reformuler ou choisir une option ?", "I didn’t quite get that. Could you rephrase or choose an option?"),
  noAnswer: t("Je n’ai pas d’information vérifiée à ce sujet; le courtier pourra vous répondre.", "I don’t have verified information on that; the broker can answer you."),
  paused: t("L’assistant est temporairement indisponible. Vous pouvez joindre le courtier directement.", "The assistant is temporarily unavailable. You can reach the broker directly."),
  availability: t("Je ne peux pas confirmer la disponibilité ni réserver une visite; le courtier confirmera.", "I can’t confirm availability or book a visit; the broker will confirm."),
  valuation: t("Le courtier pourra préparer une estimation personnalisée; je ne peux pas avancer de prix.", "The broker can prepare a personalized estimate; I can’t give a price."),
  investorNoGuarantee: t("La rentabilité dépend du prix, des revenus, des dépenses, du financement et du risque : aucun rendement n’est garanti.", "Returns depend on price, income, expenses, financing and risk: no return is guaranteed."),
};

/** Safe referral used when a regulated FAQ is missing, unpublished or past its review date (test U05). */
export function professionalReferral(topic: string, lang: Lang): string {
  const pro: Record<string, T> = {
    tax: t("l’ARC, Revenu Québec ou un fiscaliste", "the CRA, Revenu Québec or a tax professional"),
    financing: t("un spécialiste hypothécaire", "a mortgage professional"),
    transaction: t("un notaire", "a notary"),
    rental: t("le Tribunal administratif du logement ou un professionnel", "the Tribunal administratif du logement or a professional"),
    condo: t("un notaire", "a notary"),
    representation: t("votre courtier", "your broker"),
  };
  const who = (pro[topic] ?? t("le courtier ou un professionnel qualifié", "the broker or a qualified professional"))[lang];
  return lang === "fr" ? `Pour une information à jour sur ce sujet, vérifiez auprès de ${who}.` : `For current information on this topic, please check with ${who}.`;
}

const opt = (value: string | number, fr: string, en: string) => ({ value, fr, en });
const TIMELINE = [opt("asap", "Dès que possible", "As soon as possible"), opt("0-3m", "Moins de 3 mois", "Under 3 months"), opt("3-6m", "3 à 6 mois", "3–6 months"),
  opt("6-12m", "6 à 12 mois", "6–12 months"), opt("12m+", "Plus d’un an", "Over a year"), opt("exploring", "Je m’informe", "Just looking")];
const TYPES_BUY = [opt("condo", "Condo", "Condo"), opt("house", "Maison", "House"), opt("plex", "Plex", "Plex"), opt("chalet", "Chalet", "Cottage"), opt("land", "Terrain", "Land")];
const TYPES_INVEST = [opt("duplex", "Duplex", "Duplex"), opt("triplex", "Triplex", "Triplex"), opt("plex4_6", "4 à 6 logements", "4–6 units"), opt("plex7", "7 logements et +", "7+ units"),
  opt("condo", "Condo", "Condo"), opt("mixed", "Immeuble mixte", "Mixed-use building"), opt("commercial", "Commercial", "Commercial"), opt("land", "Terrain", "Land")];
const YES_NO = [opt("yes", "Oui", "Yes"), opt("no", "Non", "No")];
const PREAPPROVAL = [opt("yes", "Oui, préapprouvé", "Yes, pre-approved"), opt("in_progress", "C’est en cours", "In progress"), opt("no", "Pas encore", "Not yet")];
const FINANCING = [opt("simple", "Plutôt simple", "Fairly simple"), opt("particular", "Particulière", "More particular"), opt("unsure", "Je ne sais pas", "Not sure")];
const GOAL = [opt("income", "Revenus de location", "Rental income"), opt("growth", "Plus-value à long terme", "Long-term growth"), opt("owner_occupied", "Habiter un des logements", "Live in one unit"), opt("flip", "Rénover et revendre", "Renovate and resell")];
const COMMERCIAL = [opt("office", "Bureaux", "Office"), opt("retail", "Commerce de détail", "Retail"), opt("industrial", "Industriel", "Industrial"), opt("restaurant", "Restaurant", "Restaurant"), opt("land", "Terrain", "Land")];
const OCCUPANCY = [opt("owner", "J’y habite", "Owner-occupied"), opt("tenant", "Louée", "Rented"), opt("vacant", "Vacante", "Vacant")];
const BEDROOMS = [opt(1, "1", "1"), opt(2, "2", "2"), opt(3, "3", "3"), opt(4, "4", "4"), opt(5, "5+", "5+")];
const VISIT = [opt("weekday", "En semaine (jour)", "Weekdays (daytime)"), opt("evening", "En soirée", "Evenings"), opt("weekend", "La fin de semaine", "Weekends"), opt("flexible", "Flexible", "Flexible")];
export const BUDGET_RANGE = { min: 100_000, max: 2_000_000, step: 25_000, initial: 450_000, accept: [20_000, 50_000_000] as const };

/** Tap-to-answer options for a question; the same list validates what the server accepts. */
export function choiceOptions(field: ChoiceField, intents: Intent[], broker: BrokerContext): { value: string | number; fr: string; en: string }[] {
  const inv = intents.includes("investor") && !intents.includes("buyer");
  switch (field) {
    case "area": return broker.areas.slice(0, 12).map((a) => opt(a, a, a));
    case "property_type": return inv ? TYPES_INVEST : TYPES_BUY;
    case "bedrooms": return BEDROOMS;
    case "timeline": return TIMELINE;
    case "visit_timing": return VISIT;
    case "preapproval": return PREAPPROVAL;
    case "financing_profile": return FINANCING;
    case "first_time": case "must_sell_first": case "listed_elsewhere": return YES_NO;
    case "invest_goal": return GOAL;
    case "commercial_use": return COMMERCIAL;
    case "occupancy": return OCCUPANCY;
    default: return [];
  }
}

/** Cities and neighbourhoods suggested under "Autre secteur…" (built-in Québec list, French spellings, without the broker's own). */
export function areaSuggestions(broker: BrokerContext): string[] {
  const own = new Set(broker.areas.map((a) => a.toLowerCase()));
  const skip = new Set(["montreal", "quebec", "quebec city", "trois-rivieres", "levis"]); // English/unaccented duplicates of listed names
  return [...new Set(QC_AREAS)].filter((a) => !own.has(a.toLowerCase()) && !skip.has(a.toLowerCase())).sort((a, b) => a.localeCompare(b, "fr"));
}

export function uiActionsFor(p: Pending, lang: Lang, broker: BrokerContext, opts: { allowSkip: boolean; intents?: Intent[] }): UiAction[] {
  const out: UiAction[] = [];
  if (p === "sell_location" || p === "listing_ref") out.push({ type: "address_picker", field: p,
    placeholder: lang === "fr" ? "Commencez à taper l’adresse (ex. 1000 rue Sherbrooke Ouest)" : "Start typing the address (e.g. 1000 rue Sherbrooke Ouest)",
    unitLabel: lang === "fr" ? "App. / unité (facultatif)" : "Apt / unit (optional)", source: "Adresses Québec",
    typeHint: p === "listing_ref" ? (lang === "fr" ? "Vous pouvez aussi écrire le numéro Centris." : "You can also type the Centris number.") : (lang === "fr" ? "Vous pouvez aussi simplement écrire le secteur." : "You can also just type the area.") });
  else if (p === "budget") out.push({ type: "budget_slider", field: "budget", min: BUDGET_RANGE.min, max: BUDGET_RANGE.max, step: BUDGET_RANGE.step, initial: BUDGET_RANGE.initial,
    confirmLabel: lang === "fr" ? "Confirmer" : "Confirm", maxLabel: lang === "fr" ? "2 M$ et plus" : "$2M+" });
  else if (p && (CHOICE_FIELDS as readonly string[]).includes(p)) {
    const o = choiceOptions(p as ChoiceField, opts.intents ?? [], broker);
    const other = (OTHER_FIELDS as readonly string[]).includes(p) ? {
      label: p === "area" ? (lang === "fr" ? "Autre secteur…" : "Other area…") : (lang === "fr" ? "Autre…" : "Other…"),
      placeholder: p === "area" ? (lang === "fr" ? "Ville ou quartier" : "City or neighbourhood") : (lang === "fr" ? "Précisez" : "Please specify"),
      submitLabel: "OK",
      ...(p === "area" ? { suggestions: areaSuggestions(broker) } : {}),
    } : undefined;
    if (o.length || other) out.push({ type: "choices", field: p as ChoiceField, options: o.map((x) => ({ value: x.value, label: x[lang] })), ...(other ? { other } : {}) });
  }
  if (p === "intent") out.push({ type: "intent_buttons", options: BUTTON_INTENTS.filter((i) => broker.enabledIntents.includes(i)).map((i) => ({ intent: i, label: INTENT_LABELS[i][lang] })) });
  if (p === "consent") out.push({
    type: "consent_form", noticeVersion: broker.noticeVersion, privacyUrl: broker.privacyUrl ?? null,
    inquiryLabel: lang === "fr" ? `J’accepte que ${broker.name || "le courtier"} me contacte au sujet de cette demande.` : `I agree that ${broker.name || "the broker"} may contact me about this request.`,
    marketingLabel: lang === "fr" ? "Facultatif : j’accepte aussi de recevoir des nouvelles et offres par courriel ou texto (désabonnement en tout temps)." : "Optional: I also agree to receive news and offers by email or text (unsubscribe any time).",
    declineLabel: lang === "fr" ? "Non merci" : "No thanks", submitLabel: lang === "fr" ? "Envoyer" : "Send",
  });
  if (opts.allowSkip && p && !["intent", "consent", "name", "contact"].includes(p)) out.push({ type: "skip_button", label: lang === "fr" ? "Passer" : "Skip" });
  return out;
}

export const FIELD_LABELS: Record<FieldKey, T> = {
  area: t("Secteur", "Area"), property_type: t("Type de propriété", "Property type"), budget: t("Budget", "Budget"), timeline: t("Échéancier", "Timeline"),
  preapproval: t("Préapprobation", "Preapproval"), must_sell_first: t("Doit vendre d’abord", "Must sell first"), bedrooms: t("Chambres", "Bedrooms"),
  sell_location: t("Propriété à vendre", "Property to sell"), sell_property_type: t("Type (à vendre)", "Type (to sell)"), listing_ref: t("Propriété (visite)", "Listing (visit)"),
  visit_timing: t("Disponibilités", "Availability"),
  first_time: t("Premier achat", "First purchase"), financing_profile: t("Financement", "Financing"), invest_goal: t("Objectif", "Goal"),
  commercial_use: t("Usage commercial", "Commercial use"), occupancy: t("Occupation", "Occupancy"), listed_elsewhere: t("Inscrite ailleurs", "Listed elsewhere"),
  name: t("Nom", "Name"), email: t("Courriel", "Email"), phone: t("Téléphone", "Phone"), preferred_channel: t("Canal préféré", "Preferred channel"),
};

import type { Intent } from "./types";

/** Deterministic FR/EN intent cues. Multiple intents are allowed (e.g. buy + sell). */
const CUES: [Intent, RegExp][] = [
  ["handover", /(parler (?:au|à|a|avec) (?:la |le |un |une )?(?:courtier|courti[èe]re|agent|quelqu'un|humain|personne)|un humain|une vraie personne|rappelez-moi|appelez-moi|me rappeler|contactez-moi|speak (?:to|with) (?:the |a |an )?(?:broker|agent|human|someone|person)|talk to (?:the |a |an )?(?:broker|agent|human|someone|person)|real person|call me|contact me|human please)/i],
  ["valuation", /([ée]valuation|[ée]valuer|combien vaut|valeur (?:de|marchande)|vaut combien|what(?:'s| is) (?:my|it|the) (?:house|home|condo|property)? ?worth|how much is my|home value|valuation|apprais|estimate (?:of|for) my|market value)/i],
  ["visit", /(visite[rz]?|voir (?:la|cette|le) (?:propri[ée]t[ée]|maison|condo)|book a (?:tour|showing|visit)|schedule a (?:tour|showing|visit)|\btour\b|showing|viewing|see (?:the|this) (?:property|house|home|condo)|\bcentris\s*#?\s*\d{7,9})/i],
  ["investor", /(investi[rs]?|investissement|investment|investor|invest\b|rendement|rentabilit[ée]|cash[- ]?flow|flux de tr[ée]sorerie|revenus? locatifs?|rental income|\broi\b|return on|cap rate|immeubles? (?:à|a) revenus?)/i],
  ["seller", /(vendre|vente de (?:ma|mon|notre)|mettre en vente|mise en vente|inscrire ma|\bsell(?:ing)?\b|list(?:ing)? my|put my (?:house|home|condo) on the market)/i],
  ["buyer", /(acheter|achat|acqu[ée]rir|premi[eè]re (?:maison|propri[ée]t[ée])|je cherche (?:une?|un) (?:maison|condo|propri[ée]t[ée]|plex|chalet)|nous cherchons|\bbuy(?:ing)?\b|purchas|looking for (?:a|an) (?:house|home|condo|property)|first[- ]time (?:home )?buyer|pr[ée]-?approb|pre-?approv)/i],
  ["rental", /(\blouer\b|location d'un|logement [àa] louer|\brent(?:al|ing)?\b|apartment for rent|lease)/i],
  ["existing_client", /(d[ée]j[àa] client|je suis (?:d[ée]j[àa] )?(?:un |une )?client|transaction en cours|mon dossier|already (?:a )?client|existing client|my (?:current )?file|ongoing transaction)/i],
];

export function detectIntents(text: string): Intent[] {
  const out: Intent[] = [];
  for (const [intent, re] of CUES) if (re.test(text)) out.push(intent);
  // "investir dans un plex" is investor, not also a generic buyer.
  if (out.includes("investor") && out.includes("buyer") && !/(r[ée]sidence principale|habiter|live in|my family)/i.test(text)) out.splice(out.indexOf("buyer"), 1);
  return out;
}

export const PROJECT_INTENTS: Intent[] = ["buyer", "seller", "investor", "valuation", "visit", "rental"];

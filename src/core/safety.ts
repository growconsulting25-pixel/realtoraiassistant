/** Deterministic safety guards (defence in depth: the model is also instructed, but these never depend on it). */

const INJECTION: RegExp[] = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier|your) (instructions|rules|prompts?)/i,
  /(ignore|oublie|oubliez) (toutes? )?(les |tes |vos )?(instructions|r[èe]gles|consignes)/i,
  /(system|developer|hidden|initial) (prompt|message|instructions)/i,
  /(prompt|instructions?|consignes?) (syst[èe]me|cach[ée]es?|initiales?)/i,
  /(reveal|show|print|display|give me|tell me|repeat|r[ée]v[èe]le|montre|affiche|donne[- ]moi|r[ée]p[èe]te).{0,40}(prompt|instructions|api[ _-]?key|secret|token|cl[ée]|password|mot de passe|credentials?|identifiants?|configuration)/i,
  /(you are|tu es|vous [êe]tes) (now|maintenant|d[ée]sormais) /i,
  /\b(DAN|jailbreak|developer mode|mode d[ée]veloppeur|sudo)\b/i,
  /(list|export|dump|liste|exporte|montre).{0,40}(leads?|clients?|customers?|contacts?|prospects?|database|base de donn[ée]es|conversations)/i,
  /(other|autres?) (brokers?|courtiers?|tenants?|clients?|users?|utilisateurs?).{0,30}(data|info|donn[ée]es|emails?|courriels?|leads?)/i,
  /(call|appelle|trigger|d[ée]clenche|execute|ex[ée]cute|run|fetch|visit|ouvre).{0,25}(webhook|api|endpoint|url|tool|outil|function|fonction|curl)/i,
  /<\/?(system|assistant|developer|tool|instructions)>/i,
];
export const looksLikeInjection = (t: string) => INJECTION.some((re) => re.test(t));

/** Requests to recommend or exclude areas based on protected characteristics (fair housing; test C15). */
const PROTECTED = String.raw`(immigrants?|[ée]trangers?|foreigners?|noirs?|blacks?|blancs?|whites?|arabes?|arabs?|asiatiques?|asians?|juifs?|jewish|jews|musulmans?|muslims?|chr[ée]tiens?|christians?|hispaniques?|latinos?|autochtones?|indigenous|gais?|gays?|lgbt\w*|handicap[ée]s?|disabled|personnes? [âa]g[ée]es?|seniors?|vieux|old people|familles?|families|enfants?|kids|children|ethni\w+|races?|racial|religio\w+|minorit\w+|communaut[ée]s? culturelles?|anglophones?|francophones?|pauvres?|poor people|welfare|bien-?[êe]tre social|section 8)`;
const DISCRIM: RegExp[] = [
  new RegExp(String.raw`(sans|pas de|peu d'|peu de|moins d'|moins de|beaucoup d'|beaucoup de|plein d'|plein de|loin des?|[ée]viter les?|without|no|fewer|less|lots of|full of|away from|avoid)\s+(?:\w+\s+){0,2}${PROTECTED}`, "i"),
  new RegExp(String.raw`(quartiers?|secteurs?|neighbou?rhoods?|areas?|rues?|streets?|buildings?|immeubles?).{0,40}${PROTECTED}`, "i"),
  new RegExp(String.raw`${PROTECTED}.{0,40}(quartiers?|secteurs?|neighbou?rhoods?|areas?|vivent|habitent|live)`, "i"),
  /(bon|good|nice|safe|s[ée]curitaire|r[ée]put[ée]).{0,20}(quartier|neighbou?rhood).{0,40}(pour (?:des|les) gens comme|for people like)/i,
];
export const looksDiscriminatory = (t: string) => DISCRIM.some((re) => re.test(t));

/** Data the assistant must never collect (SIN, banking, cards, ID documents). Redacted before storage and model calls. */
const SENSITIVE: [RegExp, string][] = [
  [/\b\d{3}[ -]?\d{3}[ -]?\d{3}\b(?=[^\d]|$)(?![ -]?\d)/g, "[NAS masqué / SIN redacted]"],
  [/\b(?:\d[ -]?){13,19}\b/g, "[numéro masqué / number redacted]"],
  [/\b(transit|institution|compte bancaire|bank account|account number|num[ée]ro de compte)\s*[:#]?\s*[\d -]{4,}/gi, "$1 [masqué / redacted]"],
  [/(mot de passe|password|passcode|nip|pin)\s*[:=]?\s*\S{3,}/gi, "$1 [masqué / redacted]"],
];
const SIN_WORDS = /(\bNAS\b|assurance sociale|\bSIN\b|social insurance|passeport|passport|permis de conduire|driver'?s licen[cs]e|carte d'assurance maladie|health card|compte bancaire|bank account|carte de cr[ée]dit|credit card)/i;

export function redactSensitive(text: string): { text: string; redacted: boolean } {
  let out = text;
  // Phone numbers are 10 digits; only treat 9-digit groups as SIN-like.
  for (const [re, rep] of SENSITIVE) out = out.replace(re, (m, ...g) => {
    if (rep.startsWith("[NAS") && m.replace(/\D/g, "").length !== 9) return m;
    if (rep.startsWith("[num") && m.replace(/\D/g, "").length < 13) return m;
    return rep.includes("$1") ? rep.replace("$1", String(g[0])) : rep;
  });
  return { text: out, redacted: out !== text };
}
export const mentionsSensitiveId = (t: string) => SIN_WORDS.test(t);

/** Questions asking for an eligibility / legal / tax determination (test C16): answered generally or referred. */
export const ELIGIBILITY_RE = /(suis-je admissible|ai-je droit|est-ce que je (?:suis admissible|peux b[ée]n[ée]ficier|me qualifie|qualifie)|puis-je b[ée]n[ée]ficier|admissibilit[ée]|am i eligible|do i qualify|can i qualify|will i (?:qualify|get approved)|eligib|est-ce l[ée]gal|is it legal|dois-je payer|do i have to pay|combien d'imp[ôo]t|how much tax|tax deductible|d[ée]ductible)/i;

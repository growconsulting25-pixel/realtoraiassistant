import { fold } from "./parsers";
import type { FaqArticle, Lang } from "./types";

const STOP = new Set(("a au aux avec ce ces cet cette d de des du elle en est et il ils je j l la le les leur lui ma mais me mes mon ne nos notre nous on ou par pas pour qu que qui sa se ses son sur ta te tes ton tu un une vos votre vous y " +
  "qu est-ce c-est qu-est-ce suis-je puis-je dois-je ai-je faut-il the a an and are be can do does for from have how i if in is it me my of on or should that the this to what when where which who why will with you your am").split(" "));
const SYN: Record<string, string> = { maison: "propriete", home: "propriete", house: "propriete", property: "propriete", propriete: "propriete", acheter: "achat", buy: "achat", buying: "achat", purchase: "achat", vendre: "vente", sell: "vente", selling: "vente",
  courtier: "courtier", broker: "courtier", agent: "courtier", welcome: "bienvenue", fhsa: "celiapp", hbp: "rap", downpayment: "mise", down: "mise", preapproval: "preapprobation", "pre-approval": "preapprobation", preapproved: "preapprobation",
  inspect: "inspection", inspection: "inspection", notary: "notaire", notaire: "notaire", worth: "vaut", value: "vaut", valeur: "vaut", visite: "visite", tour: "visite", visit: "visite", cashflow: "cash-flow", "cash-flow": "cash-flow" };

export function tokens(s: string): string[] {
  return fold(s).replace(/[’']/g, " ").split(/[^a-z0-9-]+/).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => SYN[w] ?? w.replace(/s$/, ""));
}

const QUESTION_CUE = /\?|^(comment|combien|quoi|quel|quelle|quels|quelles|pourquoi|est-ce|puis-je|dois-je|ai-je|faut-il|c'est quoi|qu'est-ce|how|what|why|can|should|do|does|is|are|which|when)\b/i;

/**
 * Lexical retrieval over approved paired FR/EN articles. Returns the best usable match in the visitor's
 * language, or a "stale" marker when the best match is a regulated article that may not be used (U05).
 */
export function matchFaq(text: string, articles: FaqArticle[], lang: Lang): { article: FaqArticle | null; staleTopic: string | null; score: number } {
  if (!QUESTION_CUE.test(text.trim())) return { article: null, staleTopic: null, score: 0 };
  const q = new Set(tokens(text));
  if (!q.size) return { article: null, staleTopic: null, score: 0 };
  let best: { a: FaqArticle; s: number } | null = null;
  for (const a of articles) {
    const qa = tokens(a.question);
    if (!qa.length) continue;
    const hits = qa.filter((w) => q.has(w)).length;
    const s = hits / qa.length + hits * 0.01; // coverage of the article question, ties broken by matched terms
    if (hits >= Math.min(2, qa.length) && s >= 0.5 && (!best || s > best.s)) best = { a, s };
  }
  if (!best) return { article: null, staleTopic: null, score: 0 };
  const sameKey = articles.filter((a) => a.id === best!.a.id);
  const inLang = sameKey.find((a) => a.locale === lang) ?? best.a;
  if (!inLang.usable) return { article: null, staleTopic: inLang.regulated ? inLang.topic : null, score: best.s };
  return { article: inLang, staleTopic: null, score: best.s };
}

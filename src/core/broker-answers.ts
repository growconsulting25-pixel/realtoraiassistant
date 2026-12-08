/**
 * Answers the realtor prepares in the dashboard (no AI needed): commission wording, trusted partners and objective
 * notes per area. The assistant never invents a commission rate, a partner or an opinion on an area.
 */
import type { BrokerContext, Lang, Partner, PartnerType } from "./types";

export type BrokerTopic = { kind: "commission" } | { kind: "partner"; type: PartnerType } | { kind: "best_area" };

const ASKING = /(recommand|conseill|sugg[eé]r|conna[iî]\w*|un bon|une bonne|qui (?:est|pour)|avez-vous|vous avez|do you (?:know|have|recommend)|recommend|suggest|any good|who (?:do|should|can))/i;

/** Two places compared ("entre X et Y", "X ou Y", "X vs Y") with a choosing word, even with typos ("eilleur", "iotpion"). */
const COMPARE = /(entre\s+[\p{L}' -]{3,40}\s+(?:et|ou)\s+[\p{L}' -]{3,40}|[\p{L}-]{3,}\s+(?:ou|vs\.?|versus|or)\s+[\p{L}-]{3,})/iu;
const CHOOSE = /(eilleu|mieux|better|best|option|choisir|choix|choose|compar|recommand|conseill|pr[ée]f[ée]r|lequel|laquelle|which|plus int[ée]ressant|vaut|worth)/i;

export function brokerTopic(text: string): BrokerTopic | null {
  const t = text.toLowerCase();
  if (COMPARE.test(t) && CHOOSE.test(t) && !/(commission|hypoth|notaire|inspect)/.test(t)) return { kind: "best_area" };
  if (/\b(which|what|quel|quelle|quels|quelles)\s+(?:\w+\s+)?(area|areas|neighbou?rhoods?|part|parts|quartiers?|secteurs?|coins?|villes?|r[ée]gions?)\b/i.test(t)
      && /(nice|good|great|best|safe|recommend|bien|bon|bonne|beau|belle|int[ée]ressant|meilleur|conseill|recommand|pour (?:investir|acheter|une famille|vivre)|to (?:live|buy|invest))/i.test(t)) return { kind: "best_area" };
  if (/(commission|honoraires|frais de courtage|r[ée]mun[ée]ration|combien (?:vous )?(?:charg|prenez|demandez)|your fees?\b|what do you charge|how much do you charge|realtor fees?)/i.test(t)) return { kind: "commission" };
  if (/(courtier|conseill[eè]re?|sp[ée]cialiste|agent) (?:hypoth[ée]caire|en (?:pr[eê]t|financement)|financier)|mortgage (?:broker|advisor|specialist|agent)/i.test(t)) return { kind: "partner", type: "mortgage" };
  if (ASKING.test(t)) {
    if (/notaire|notary/.test(t)) return { kind: "partner", type: "notary" };
    if (/inspect(?:eur|rice|ion|or)/.test(t)) return { kind: "partner", type: "inspector" };
    if (/[ée]valuateur|appraiser/.test(t)) return { kind: "partner", type: "appraiser" };
    if (/(hypoth[eè]que|financement|mortgage|financing|pr[eê]t)/.test(t)) return { kind: "partner", type: "mortgage" };
  }
  if (/(meilleur|meilleure|best|bon|bonne|good|recommand\w*|conseill\w*|id[ée]al|o[uù] (?:investir|acheter)|where (?:to|should i) (?:invest|buy))/i.test(t)
      && /(quartier|secteur|ville|r[ée]gion|coin|neighbou?rhood|area|city|town|region|investir|acheter|invest|buy)/i.test(t)
      && /(quartier|secteur|ville|r[ée]gion|coin|neighbou?rhood|area|city|town|region|o[uù] |where)/i.test(t)) return { kind: "best_area" };
  return null;
}

const PRO: Record<PartnerType, [string, string]> = {
  mortgage: ["un courtier hypothécaire", "a mortgage broker"], notary: ["un notaire", "a notary"], inspector: ["un inspecteur en bâtiment", "a building inspector"],
  appraiser: ["un évaluateur agréé", "a certified appraiser"], other: ["un professionnel", "a professional"],
};
const clean = (s: string | undefined, n = 80) => (s ?? "").replace(/[<>{}`]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
const who = (b: BrokerContext, lang: Lang) => b.name || (lang === "fr" ? "le courtier" : "the broker");

export function describePartners(list: Partner[], lang: Lang): string {
  return list.slice(0, 3).map((p) => {
    const reach = [clean(p.phone, 30), clean(p.email, 80), clean(p.url, 120)].filter(Boolean).join(", ");
    return `${clean(p.name)}${p.company ? ` (${clean(p.company)})` : ""}${reach ? ` — ${reach}` : ""}`;
  }).join(lang === "fr" ? " ; " : "; ");
}

export function partnerOffer(b: BrokerContext, type: PartnerType, lang: Lang): string | null {
  const list = (b.partners ?? []).filter((p) => p.type === type && p.name);
  if (!list.length) return null;
  return lang === "fr" ? `Si cela peut aider, ${who(b, lang)} recommande ${PRO[type][0]} : ${describePartners(list, lang)}. Vous restez libre de choisir le professionnel de votre choix.`
    : `If it helps, ${who(b, lang)} recommends ${PRO[type][1]}: ${describePartners(list, lang)}. You are free to choose any professional you like.`;
}

export function brokerAnswer(topic: BrokerTopic, b: BrokerContext, lang: Lang, mentionedAreas: string[] = []): string {
  const w = who(b, lang);
  if (topic.kind === "commission") {
    const own = clean(lang === "fr" ? b.commission?.fr : b.commission?.en, 600);
    if (own) return own;
    return lang === "fr" ? `La rémunération de ${w} dépend de votre projet et se discute directement avec ${w}. Je peux transmettre votre demande pour qu’on vous en parle.`
      : `${w}'s fees depend on your project and are discussed directly with ${w}. I can pass on your request so you can talk about it.`;
  }
  if (topic.kind === "partner") {
    return partnerOffer(b, topic.type, lang) ?? (lang === "fr" ? `${w} pourra vous recommander ${PRO[topic.type][0]} de confiance. Voulez-vous que ${w} vous contacte ?`
      : `${w} can recommend ${PRO[topic.type][1]} they trust. Would you like ${w} to contact you?`);
  }
  // best_area: objective criteria and the broker's own notes, never a ranking based on who lives somewhere.
  const notes = (b.areaNotes ?? []).filter((n) => n.area && (lang === "fr" ? n.fr : n.en));
  const lower = mentionedAreas.map((a) => a.toLowerCase());
  const pick = [...notes.filter((n) => lower.includes(n.area.toLowerCase())), ...notes.filter((n) => !lower.includes(n.area.toLowerCase()))].slice(0, 4);
  const intro = lang === "fr" ? "Le meilleur secteur dépend surtout de vos critères : budget, type de propriété, rendement visé, transport, services et projets à venir."
    : "The best area mostly depends on your criteria: budget, property type, target return, transit, services and upcoming projects.";
  if (!pick.length) return `${intro} ${lang === "fr" ? `${w} connaît bien le marché local et pourra comparer les secteurs avec vous.` : `${w} knows the local market well and can compare areas with you.`}`;
  const lines = pick.map((n) => `${clean(n.area, 60)} : ${clean(lang === "fr" ? n.fr : n.en, 300)}`).join(" • ");
  return `${intro} ${lang === "fr" ? `Voici ce que ${w} observe :` : `Here is what ${w} observes:`} ${lines}`;
}

export function listedElsewhereNotice(b: BrokerContext, lang: Lang): string {
  const w = who(b, lang);
  return lang === "fr" ? `Merci de la précision. Tant que le contrat de courtage avec l’autre courtier est en vigueur, ${w} ne peut pas intervenir pour cette vente; vous pourrez en reparler à la fin de ce contrat.`
    : `Thanks for letting me know. While the brokerage contract with the other broker is in effect, ${w} cannot act on this sale; you can talk again once that contract ends.`;
}

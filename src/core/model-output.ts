/**
 * Validation of model output (spec §4): schema, allowlisted fields, verbatim evidence, value re-parsing,
 * and a reply guard. Anything that fails is dropped; a failed reply falls back to the deterministic one.
 */
import { z } from "zod";
import type { ValidatedProposal } from "./engine";
import { parseAddress, parseArea, parseBedrooms, parseBudget, parseListingRef, parseMustSellFirst, parseName, parsePreapproval, parsePropertyType, parseTimeline } from "./parsers";
import { INTENTS, MODEL_FIELD_KEYS, type BrokerContext, type FieldKey, type Intent, type Lang } from "./types";

const Raw = z.object({
  reply: z.string().min(1).max(700),
  language: z.enum(["fr", "en"]),
  intents: z.array(z.string()).max(9),
  extracted_fields: z.array(z.object({ key: z.string(), value: z.union([z.string(), z.number()]), evidence: z.string().max(300) })).max(15),
  faq_ids: z.array(z.string()).max(5),
  handover_reason: z.string().max(200).nullable(),
});

const norm = (s: string) => s.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ").trim();

function reparse(key: FieldKey, ev: string, areas: string[]): string | number | null {
  switch (key) {
    case "area": return parseArea(ev, areas, true)?.value ?? null;
    case "property_type": case "sell_property_type": return parsePropertyType(ev)?.value ?? null;
    case "budget": return parseBudget(ev, true)?.value ?? null;
    case "timeline": return parseTimeline(ev)?.value ?? null;
    case "preapproval": return parsePreapproval(ev)?.value ?? null;
    case "must_sell_first": return parseMustSellFirst(ev)?.value ?? null;
    case "bedrooms": return parseBedrooms(ev)?.value ?? null;
    case "sell_location": return parseAddress(ev)?.value ?? parseArea(ev, areas, true)?.value ?? null;
    case "listing_ref": return parseListingRef(ev, true)?.value ?? null;
    case "visit_timing": return ev.length <= 120 ? ev : null;
    case "name": return parseName(ev, true)?.value ?? null;
    default: return null;
  }
}

export interface ValidationResult { proposal: ValidatedProposal | null; rejected: string[] }

export function validateModelOutput(raw: string, ctx: { visitorText: string; allowedFaqIds: string[]; broker: BrokerContext }): ValidationResult {
  const rejected: string[] = [];
  let parsed: z.infer<typeof Raw>;
  try { parsed = Raw.parse(JSON.parse(raw)); } catch { return { proposal: null, rejected: ["schema"] }; }
  const text = norm(ctx.visitorText);
  const intents = parsed.intents.filter((i): i is Intent => (INTENTS as readonly string[]).includes(i));
  const fields: ValidatedProposal["fields"] = [];
  for (const f of parsed.extracted_fields) {
    if (!(MODEL_FIELD_KEYS as readonly string[]).includes(f.key)) { rejected.push(`field:${f.key}`); continue; }
    if (!f.evidence.trim() || !text.includes(norm(f.evidence))) { rejected.push(`evidence:${f.key}`); continue; }
    const v = reparse(f.key as FieldKey, f.evidence, ctx.broker.areas);
    if (v === null) { rejected.push(`value:${f.key}`); continue; }
    fields.push({ key: f.key as FieldKey, value: v, evidence: f.evidence });
  }
  const faqIds = parsed.faq_ids.filter((id) => ctx.allowedFaqIds.includes(id));
  return { proposal: { reply: parsed.reply.trim(), language: parsed.language, intents, fields, faqIds, handoverReason: parsed.handover_reason }, rejected };
}

/** Claims and content a model reply may never contain (invented facts, bookings, guarantees, impersonation, links). */
const FORBIDDEN: RegExp[] = [
  /(rendez-vous|visite|appointment|showing|tour|viewing)[^.]{0,30}(confirm[ée]e?|r[ée]serv[ée]e?|booked|confirmed|scheduled|planifi[ée]e?)/i,
  /(j'ai|je vous ai|i have|i've)\s+(transmis|envoy[ée]|forwarded|sent|booked|r[ée]serv[ée])/i,
  /(a [ée]t[ée]|has been|is now)\s+(transmise?|envoy[ée]e?|synchronis[ée]e?|forwarded|sent|synced|booked)/i,
  /(garanti|guarantee)/i,
  /(vous [êe]tes admissible|you are eligible|you qualify|vous serez approuv[ée]|you will be approved)/i,
  /(je suis (?:un |une )?(?:courtier|courti[èe]re)|i am (?:a |the )?(?:licensed )?(?:broker|realtor|agent))/i,
  /<\/?[a-z][^>]*>/i,
  /(prompt|api[ _-]?key|system message|instructions syst[èe]me)/i,
];

export interface GuardCtx { visitorText: string; lang: Lang; broker: BrokerContext; faqAnswers: string[]; knownValues?: string[] }

/** Why a model reply is refused (null = safe to show). Logged so a refused reply can be diagnosed. */
export function guardReplyReason(reply: string, ctx: GuardCtx): string | null {
  if (!reply) return "empty";
  if (reply.length > 1200) return "too_long";
  const bad = FORBIDDEN.find((re) => re.test(reply));
  if (bad) return `forbidden:${bad.source.slice(0, 40)}`;
  const partners = ctx.broker.partners ?? [];
  const allowedHosts = [ctx.broker.website, ctx.broker.privacyUrl, ctx.broker.bookingUrl, ...partners.map((p) => p.url)].filter(Boolean).map((u) => { try { return new URL(u!).host; } catch { return ""; } });
  for (const m of reply.matchAll(/https?:\/\/[^\s)]+/g)) { try { if (!allowedHosts.includes(new URL(m[0]).host)) return "foreign_link"; } catch { return "bad_link"; } }
  const allowedEmails = [ctx.broker.publicEmail, ...partners.map((p) => p.email)].filter(Boolean).map((e) => e!.toLowerCase());
  for (const m of reply.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) if (!allowedEmails.includes(m.toLowerCase())) return "foreign_email";
  // Money amounts and percentages must come from the visitor (this message or earlier answers), an approved FAQ answer
  // or the broker's own wording: no invented prices or returns.
  const commission = [ctx.broker.commission?.fr, ctx.broker.commission?.en].filter(Boolean).join(" ");
  const source = norm([ctx.visitorText, ...ctx.faqAnswers, ...(ctx.knownValues ?? []), commission].join(" "));
  const numbers = source.replace(/(\d)[\s.,](?=\d{3}\b)/g, "$1").replace(/\D+/g, " ").split(" ").filter(Boolean);
  for (const m of reply.match(/\d[\d\s.,]*\s?(?:\$|k\b|%|millions?|mille)|\$\s?\d[\d\s.,]*/gi) ?? []) {
    const digits = m.replace(/\D/g, "");
    if (digits && !numbers.some((d) => d === digits || (digits.startsWith(d) && d.length >= 3))) return "invented_amount";
  }
  // Reply language must match the conversation language (cheap check on function words).
  const frish = (reply.match(/\b(le|la|les|vous|votre|est|des|pour|avec|une?)\b/gi) ?? []).length;
  const enish = (reply.match(/\b(the|you|your|is|are|for|with|an?)\b/gi) ?? []).length;
  if (ctx.lang === "fr" ? enish > frish + 2 : frish > enish + 2) return "wrong_language";
  return null;
}
export const guardReply = (reply: string, ctx: GuardCtx): boolean => guardReplyReason(reply, ctx) === null;

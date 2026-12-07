import type { FaqArticle, Lang } from "./types";

/** Topics whose answers state legal, tax or financing facts: suppressed when unreviewed or past review date (spec §10). */
export const REGULATED_TOPICS = new Set(["financing", "tax", "transaction", "representation", "condo", "rental"]);

export interface SeedArticle {
  id: string; topic: string; status: string; source_reference: string | null; source_verified: boolean;
  reviewed_at: string | null; review_due_at: string | null; suggested_intent?: string;
  fr: { question: string; answer: string }; en: { question: string; answer: string };
}

/** Expand the paired handoff knowledge base into one row per locale. Imported as pending_review: never auto-published. */
export function expandSeed(kb: { articles: SeedArticle[] }) {
  return kb.articles.flatMap((a) => (["fr", "en"] as Lang[]).map((locale) => ({
    paired_key: a.id, locale, topic: a.topic, question: a[locale].question, answer: a[locale].answer, suggested_intent: a.suggested_intent ?? null,
    regulated: REGULATED_TOPICS.has(a.topic), source_url: a.source_reference, source_verified: a.source_verified,
  })));
}

/** Usability rule applied at retrieval time. */
export function isUsable(a: { status: string; regulated: boolean; reviewed_at: string | Date | null; review_due_at: string | Date | null }, now = new Date()): boolean {
  if (a.status !== "published") return false;
  if (!a.regulated) return true;
  return !!a.reviewed_at && !!a.review_due_at && new Date(a.review_due_at) > now;
}

export function toFaq(row: { paired_key: string; locale: Lang; topic: string; question: string; answer: string; suggested_intent: string | null; regulated: boolean; status: string; reviewed_at: string | Date | null; review_due_at: string | Date | null }, now = new Date()): FaqArticle {
  return { id: row.paired_key, locale: row.locale, topic: row.topic, question: row.question, answer: row.answer, suggestedIntent: row.suggested_intent, regulated: row.regulated, usable: isUsable(row, now) };
}

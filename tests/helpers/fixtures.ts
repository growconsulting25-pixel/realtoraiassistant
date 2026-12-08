import fs from "node:fs";
import { expandSeed, toFaq } from "../../src/core/knowledge-seed";
import { initialState, type BrokerContext, type ConvState, type FaqArticle, type VisitorAction } from "../../src/core/types";
import { runTurn, type TurnOutput } from "../../src/core/engine";
import { redactSensitive } from "../../src/core/safety";

export const broker: BrokerContext = {
  name: "Julie Tremblay", agency: "Immeubles Test", areas: ["Laval", "Blainville"], publicEmail: "julie@example.test", publicPhone: "+15145550100",
  website: "https://julie.example.test", privacyUrl: "https://julie.example.test/confidentialite", bookingUrl: null,
  enabledIntents: ["buyer", "seller", "investor", "valuation", "visit", "handover"], noticeVersion: "v1",
};

const kb = JSON.parse(fs.readFileSync("spec/knowledge_base.json", "utf8"));
/** All handoff articles, published and reviewed (test fixture only: production requires human review). */
export function faqs(opts: { staleRegulated?: boolean } = {}): FaqArticle[] {
  const due = opts.staleRegulated ? "2020-01-01T00:00:00Z" : "2099-01-01T00:00:00Z";
  return expandSeed(kb).map((r) => toFaq({ ...r, status: "published", reviewed_at: "2026-12-01T00:00:00Z", review_due_at: due } as never));
}

/** Drive the engine through several turns. */
export function converse(turns: (string | VisitorAction)[], opts: { state?: ConvState; faqs?: FaqArticle[]; broker?: BrokerContext } = {}) {
  let state = opts.state ?? initialState("fr");
  const outs: TurnOutput[] = [];
  for (const t of turns) {
    const red = typeof t === "string" ? redactSensitive(t) : null;
    const out = runTurn({ state, text: red?.text ?? null, action: typeof t === "string" ? null : t, broker: opts.broker ?? broker, faqs: opts.faqs ?? faqs(), sensitiveRedacted: red?.redacted });
    outs.push(out); state = out.state;
  }
  return { state, outs, last: outs[outs.length - 1] };
}

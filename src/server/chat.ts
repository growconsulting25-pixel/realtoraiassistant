/**
 * Public conversation API (spec §6): session creation, message turns, explicit consent, delivery status.
 * The engine is authoritative; the optional model is bounded, validated and replaceable by a deterministic reply.
 */
import { z } from "zod";
import { applyConsent, runTurn, type TurnInput, type TurnOutput, type ValidatedProposal } from "../core/engine";
import { toFaq } from "../core/knowledge-seed";
import { guardReplyReason, validateModelOutput } from "../core/model-output";
import { OUTPUT_SCHEMA, PROMPT_VERSION, systemPrompt, userPrompt } from "../core/prompt";
import { MSG, uiActionsFor } from "../core/replies";
import { getAddressProvider } from "./address";
import { redactSensitive } from "../core/safety";
import { initialState, INTENTS, CHOICE_FIELDS, ADDRESS_FIELDS, type ConvState, type FaqArticle, type Lang, type UiAction } from "../core/types";
import { estimateCostMicroCad, getModel, modelLimits } from "../providers";
import { ModelError } from "../providers/types";
import { hostAllowed, resolveAssistant, type AssistantCtx } from "./assistants";
import { ipHash, randomToken, sha256 } from "./crypto";
import { many, one, service, withTenant, type Queryable } from "./db";
import { HttpError, json, readJson } from "./http";
import { syncLead } from "./leads";
import { log } from "./log";
import { processOutbox } from "./outbox";
import { rateLimit } from "./ratelimit";
import { SESSION_TTL_MS, signSession, verifySession } from "./tokens";
import { countConversation, quotaState } from "./usage";

export interface ReqCtx { ip?: string; waitUntil?: (p: Promise<unknown>) => void; selfHost?: string | null }

export interface TurnView {
  reply: string; ui: UiAction[]; language: Lang; state: string; pending: string | null;
  lead: { captured: boolean; syncStatus: string | null };
}

const SessionBody = z.object({ hostOrigin: z.string().max(300).nullable().optional(), path: z.string().max(500).optional(), language: z.enum(["fr", "en"]).optional(), test: z.boolean().optional() });
const Action = z.union([
  z.object({ type: z.literal("select_intent"), intent: z.enum(INTENTS) }),
  z.object({ type: z.literal("skip") }),
  z.object({ type: z.literal("set_language"), language: z.enum(["fr", "en"]) }),
  z.object({ type: z.literal("answer"), field: z.enum(CHOICE_FIELDS), value: z.union([z.string().max(80), z.number().int().min(0).max(50_000_000),
    z.object({ text: z.string().min(3).max(200), key: z.string().min(8).max(400), unit: z.string().regex(/^[\p{L}\d -]{1,12}$/u).optional() }).strict(),
    z.object({ other: z.string().min(2).max(60) }).strict()]) }),
]);
const MessageBody = z.object({ clientMessageId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), text: z.string().max(2000).optional(), action: Action.optional() })
  .refine((b) => (b.text && b.text.trim()) || b.action, "text or action required");
const ConsentBody = z.object({ clientMessageId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), inquiry: z.boolean(), marketing: z.boolean() });

/** Page the conversation started on: origin + path only (query strings and fragments can carry secrets). */
const sanitizeSource = (origin?: string | null, p?: string) => { if (!origin) return null; try { const u = new URL(p ?? "/", origin); return (u.origin + u.pathname).slice(0, 300); } catch { return null; } };

function contactAlternative(a: AssistantCtx): UiAction[] {
  return a.broker.publicEmail || a.broker.publicPhone ? [{ type: "contact_alternative", email: a.broker.publicEmail ?? null, phone: a.broker.publicPhone ?? null }] : [];
}

/** POST /api/widget/:publicId/session */
export async function createSession(req: Request, publicId: string, ctx: ReqCtx): Promise<Response> {
  const a = await resolveAssistant(publicId);
  if (!a) throw new HttpError(404, "not_found");
  const body = SessionBody.parse(await readJson(req));
  const selfHost = ctx.selfHost ?? null;
  const fromSelf = !!body.hostOrigin && !!selfHost && (() => { try { return new URL(body.hostOrigin!).host === selfHost; } catch { return false; } })();
  if (!hostAllowed(a, body.hostOrigin ?? null, selfHost)) throw new HttpError(403, "origin_not_allowed");
  if (!(await rateLimit(`sess:${ipHash(ctx.ip)}`, 30, 600))) throw new HttpError(429, "rate_limited");
  const isTest = body.test === true && fromSelf; // dashboard preview / sandbox test: excluded from metrics and billing
  const lang: Lang = body.language ?? a.locale;
  const tenantActive = !["suspended", "cancelled"].includes(a.tenantStatus);
  if (!isTest && (a.status !== "active" || !tenantActive)) {
    return json({ paused: true, reply: MSG.paused[lang], ui: contactAlternative(a) }, { status: 200 }); // U07: new sessions paused
  }
  return withTenant(a.tenantId, async (tx) => {
    const q = await quotaState(tx);
    if (!isTest && (!q.active || (q.exhausted && q.mode === "pause"))) return json({ paused: true, reply: MSG.paused[lang], ui: contactAlternative(a) });
    const state = initialState(lang);
    state.pending = "intent";
    const conv = await one<{ id: string }>(tx, `INSERT INTO conversations (tenant_id, assistant_id, session_hash, locale, state, collected_fields_json, pending_field, is_test, source_path)
      VALUES ($1,$2,$3,$4,'new',$5,'intent',$6,$7) RETURNING id`, [a.tenantId, a.id, sha256(randomToken()), lang, JSON.stringify(state), isTest, sanitizeSource(body.hostOrigin, body.path)]);
    const token = signSession({ t: a.tenantId, a: a.id, c: conv!.id, exp: Date.now() + SESSION_TTL_MS });
    const welcome = (lang === "fr" ? a.welcome.fr : a.welcome.en) || defaultWelcome(a, lang);
    await tx.query(`INSERT INTO messages (tenant_id, conversation_id, role, content, model_metadata) VALUES ($1,$2,'assistant',$3,'{"source":"welcome"}')`, [a.tenantId, conv!.id, welcome]);
    return json({ token, conversationId: conv!.id, expiresInSec: SESSION_TTL_MS / 1000, reply: welcome, ui: uiActionsFor("intent", lang, a.broker, { allowSkip: false }), language: lang, isTest });
  });
}

function defaultWelcome(a: AssistantCtx, lang: Lang) {
  const who = a.broker.name || (lang === "fr" ? "votre courtier" : "your broker");
  return lang === "fr" ? `Bonjour! Je suis l’assistant virtuel (IA) de ${who}, pas un courtier. Comment puis-je vous aider ?` : `Hello! I’m ${who}’s virtual assistant (AI), not a broker. How can I help?`;
}

function auth(req: Request, conversationId: string) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  const c = verifySession(token);
  if (!c || c.c !== conversationId) throw new HttpError(401, "invalid_session");
  return c;
}

async function loadFaqs(tx: Queryable): Promise<FaqArticle[]> {
  const rows = await many<Parameters<typeof toFaq>[0] & { tenant_id: string | null }>(tx, `SELECT tenant_id, paired_key, locale, topic, question, answer, suggested_intent, regulated, status, reviewed_at, review_due_at FROM knowledge_articles WHERE status = 'published'`);
  // Tenant articles override a global article with the same key only when the global one is not regulated (spec §10).
  const globals = rows.filter((r) => !r.tenant_id), own = rows.filter((r) => r.tenant_id);
  const blocked = new Set(globals.filter((g) => g.regulated).map((g) => g.paired_key));
  const ownKeys = new Set(own.filter((o) => !blocked.has(o.paired_key)).map((o) => `${o.paired_key}:${o.locale}`));
  return [...globals.filter((g) => !ownKeys.has(`${g.paired_key}:${g.locale}`)), ...own.filter((o) => !blocked.has(o.paired_key))].map((r) => toFaq(r));
}

async function leadView(tx: Queryable, conversationId: string) {
  const l = await one<{ sync_status: string }>(tx, `SELECT sync_status FROM leads WHERE conversation_id = $1`, [conversationId]);
  return { captured: !!l, syncStatus: l?.sync_status ?? null };
}

/** Optional model pass. Any failure returns null: the deterministic reply stands (C12). */
async function modelPass(a: AssistantCtx, state: ConvState, out1: TurnOutput, text: string, faqs: FaqArticle[]) {
  const model = getModel();
  const skip = !model ? "not_configured" : a.broker.aiMode !== "smart" ? "guided_mode" : !out1.modelAllowed ? "safety_rule" : !text ? "button_answer" : null;
  if (skip || !model) {
    if (skip && skip !== "button_answer" && skip !== "not_configured") log("info", "model.skipped", { tenant: a.tenantId, reason: skip });
    return { proposal: null as ValidatedProposal | null, meta: { source: "deterministic", skipped: skip ?? "not_configured" } as Record<string, unknown> };
  }
  const lim = modelLimits();
  try {
    const r = await model.complete({ system: systemPrompt(a.broker), user: userPrompt({ state: out1.state, broker: a.broker, faqs, text }), schema: OUTPUT_SCHEMA as never, maxOutputTokens: lim.maxOutputTokens, timeoutMs: lim.timeoutMs });
    const v = validateModelOutput(r.raw, { visitorText: text, allowedFaqIds: faqs.filter((f) => f.usable).map((f) => f.id), broker: a.broker });
    log("info", "model.used", { tenant: a.tenantId, valid: !!v.proposal, tokens_in: r.tokensIn, tokens_out: r.tokensOut });
    return { proposal: v.proposal, meta: { source: "model", provider: model.name, model: r.model, tokens_in: r.tokensIn, tokens_out: r.tokensOut, rejected: v.rejected, valid: !!v.proposal } };
  } catch (e) {
    const cat = e instanceof ModelError ? e.category : "unknown";
    log("warn", "model.fallback", { tenant: a.tenantId, category: cat, detail: (e as Error).message.slice(0, 160) });
    return { proposal: null, meta: { source: "deterministic", fallback: cat } };
  }
}

/** Acquire a short per-conversation lease so turns are processed one at a time across instances. */
async function withConvLock<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
  const key = `lock:conv:${conversationId}`;
  const got = await service().query(`INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)
    ON CONFLICT (key) DO UPDATE SET window_start = now(), count = 1 WHERE rate_limits.window_start < now() - interval '30 seconds' RETURNING key`, [key]);
  if (!got.rows.length) throw new HttpError(409, "turn_in_progress");
  try { return await fn(); } finally { await service().query(`DELETE FROM rate_limits WHERE key = $1`, [key]); }
}

/** A picked address is confirmed with Adresses Québec before the engine may store it; the client's label is never trusted. */
async function checkAddress(action: z.infer<typeof Action> | undefined): Promise<TurnInput["addressCheck"]> {
  if (action?.type !== "answer" || !(ADDRESS_FIELDS as readonly string[]).includes(action.field)) return null;
  if (typeof action.value !== "object" || !("key" in action.value)) return "failed";
  const v = await getAddressProvider()?.verify(action.value.text, action.value.key);
  if (!v) return "failed";
  const unit = action.value.unit?.trim();
  return { field: action.field as "sell_location" | "listing_ref", label: unit ? `${v.label} (app. ${unit})` : v.label };
}

/** GET /api/chat/:conversationId/address?q= — address suggestions while the visitor types (no personal data stored or logged). */
export async function handleAddressSuggest(req: Request, conversationId: string, ctx: ReqCtx): Promise<Response> {
  auth(req, conversationId);
  if (!(await rateLimit(`addr:${conversationId}`, 120, 600)) || !(await rateLimit(`addrip:${ipHash(ctx.ip)}`, 300, 600))) throw new HttpError(429, "rate_limited");
  const q = (new URL(req.url).searchParams.get("q") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (q.length < 3) return json({ suggestions: [] });
  const p = getAddressProvider();
  return json({ suggestions: p ? await p.suggest(q) : [], source: "Adresses Québec" });
}

/** POST /api/chat/:conversationId/messages */
export async function handleMessage(req: Request, conversationId: string, ctx: ReqCtx): Promise<Response> {
  const claims = auth(req, conversationId);
  const body = MessageBody.parse(await readJson(req));
  if (!(await rateLimit(`msg:${conversationId}`, 30, 60)) || !(await rateLimit(`msgip:${ipHash(ctx.ip)}`, 90, 60))) throw new HttpError(429, "rate_limited");
  const a = await resolveAssistant((await one<{ public_id: string }>(service(), `SELECT public_id FROM assistants WHERE id = $1`, [claims.a]))?.public_id ?? "");
  if (!a || a.tenantId !== claims.t) throw new HttpError(401, "invalid_session");

  const view = await withConvLock(conversationId, async () => {
    // Transaction 1: idempotency + durable visitor message (nothing is lost if anything later fails).
    const pre = await withTenant(a.tenantId, async (tx) => {
      const conv = await one<{ collected_fields_json: ConvState; is_test: boolean }>(tx, `SELECT collected_fields_json, is_test FROM conversations WHERE id = $1`, [conversationId]);
      if (!conv) throw new HttpError(404, "not_found");
      const prev = await one<{ id: string; response_json: TurnView | null }>(tx, `SELECT id, response_json FROM messages WHERE conversation_id = $1 AND client_message_id = $2`, [conversationId, body.clientMessageId]);
      if (prev?.response_json) return { replay: prev.response_json };
      const red = body.text ? redactSensitive(body.text.trim()) : null;
      if (!prev) await tx.query(`INSERT INTO messages (tenant_id, conversation_id, role, content, client_message_id) VALUES ($1,$2,'visitor',$3,$4)`,
        [a.tenantId, conversationId, red?.text ?? `[ui:${body.action!.type}${"intent" in body.action! ? ":" + body.action!.intent : ""}${"field" in body.action! ? ":" + body.action!.field + "=" + (typeof body.action!.value === "object" ? ("text" in body.action!.value ? body.action!.value.text : body.action!.value.other) : String(body.action!.value)).slice(0, 120) : ""}]`, body.clientMessageId]);
      return { conv, red, faqs: await loadFaqs(tx), quota: await quotaState(tx) };
    });
    if ("replay" in pre) return pre.replay as TurnView; // duplicate delivery: same answer, no side effects (R05)

    const state: ConvState = { ...initialState(), ...pre.conv.collected_fields_json };
    const input = { state, text: pre.red?.text ?? null, action: body.action ?? null, broker: a.broker, faqs: pre.faqs, sensitiveRedacted: pre.red?.redacted, addressCheck: await checkAddress(body.action) };
    const out1 = runTurn(input);
    const allowModel = !pre.quota.exhausted || pre.conv.is_test;
    const { proposal, meta } = allowModel ? await modelPass(a, state, out1, pre.red?.text ?? "", pre.faqs) : { proposal: null, meta: { source: "deterministic", fallback: "quota" } };
    const out = proposal ? runTurn({ ...input, proposal }) : out1;
    let reply = out.reply;
    if (proposal) {
      const faqAnswers = pre.faqs.filter((f) => out.faqIds.includes(f.id) || proposal.faqIds.includes(f.id)).map((f) => f.answer);
      // Values the visitor already gave (e.g. their budget) may be repeated by the model.
      const knownValues = Object.values(out.state.fields).filter((f) => f?.status === "provided" && f.value !== null).map((f) => String(f!.value));
      const why = proposal.language !== out.state.locale ? "language_mismatch"
        : guardReplyReason(proposal.reply, { visitorText: pre.red?.text ?? "", lang: out.state.locale, broker: a.broker, faqAnswers, knownValues });
      if (!why) {
        // The model answers; the application always asks the next question itself (so it is never stale or skipped).
        const q = out.question ?? "";
        let answer = proposal.reply.trim();
        if (q) {
          // If the model still ended with its own question, replace it by the application's question.
          const sentences = answer.match(/[^.!?]+[.!?]+["»”)]*\s*|[^.!?]+$/g) ?? [answer];
          if (sentences.length > 1 && sentences[sentences.length - 1].trim().endsWith("?")) answer = sentences.slice(0, -1).join("").trim();
        }
        reply = q && !answer.includes(q) ? `${answer} ${q}` : answer;
      } else { meta.reply_rejected = why; log("info", "model.reply_rejected", { tenant: a.tenantId, reason: why }); }
    }
    meta.prompt_version = PROMPT_VERSION; meta.faq_ids = out.faqIds;

    // Transaction 2: state, assistant message, usage, lead + outbox (atomic).
    return withTenant(a.tenantId, async (tx) => {
      await tx.query(`UPDATE conversations SET collected_fields_json=$2, state=$3, intent_json=$4, pending_field=$5, locale=$6, last_seen_at=now() WHERE id=$1`,
        [conversationId, JSON.stringify(out.state), out.state.state, JSON.stringify(out.state.intents), out.state.pending, out.state.locale]);
      if (!pre.conv.is_test) await countConversation(tx, a.tenantId, conversationId);
      if (meta.source === "model") await tx.query(`INSERT INTO usage_events (tenant_id, conversation_id, event_type, tokens_in, tokens_out, estimated_cost_micro_cad) VALUES ($1,$2,'model_call',$3,$4,$5)`,
        [a.tenantId, conversationId, meta.tokens_in ?? 0, meta.tokens_out ?? 0, estimateCostMicroCad(Number(meta.tokens_in ?? 0), Number(meta.tokens_out ?? 0))]);
      if (meta.fallback && meta.fallback !== "quota") await tx.query(`INSERT INTO usage_events (tenant_id, conversation_id, event_type) VALUES ($1,$2,'model_fallback')`, [a.tenantId, conversationId]);
      await syncLead(tx, a.tenantId, conversationId, out.state);
      const v: TurnView = { reply, ui: out.ui, language: out.state.locale, state: out.state.state, pending: out.state.pending, lead: await leadView(tx, conversationId) };
      await tx.query(`INSERT INTO messages (tenant_id, conversation_id, role, content, model_metadata) VALUES ($1,$2,'assistant',$3,$4)`, [a.tenantId, conversationId, reply, JSON.stringify(meta)]);
      await tx.query(`UPDATE messages SET response_json=$3 WHERE conversation_id=$1 AND client_message_id=$2`, [conversationId, body.clientMessageId, JSON.stringify(v)]);
      return v;
    });
  });
  if (view.lead.captured && view.lead.syncStatus === "pending") ctx.waitUntil?.(processOutbox({ tenantId: a.tenantId, limit: 5 }).catch(() => {}));
  return json(view);
}

/** POST /api/chat/:conversationId/consent — explicit, purpose-separated permission (never inferred). */
export async function handleConsent(req: Request, conversationId: string, ctx: ReqCtx): Promise<Response> {
  const claims = auth(req, conversationId);
  const body = ConsentBody.parse(await readJson(req));
  const a = await resolveAssistant((await one<{ public_id: string }>(service(), `SELECT public_id FROM assistants WHERE id = $1`, [claims.a]))?.public_id ?? "");
  if (!a || a.tenantId !== claims.t) throw new HttpError(401, "invalid_session");
  const view = await withConvLock(conversationId, () => withTenant(a.tenantId, async (tx) => {
    const conv = await one<{ collected_fields_json: ConvState }>(tx, `SELECT collected_fields_json FROM conversations WHERE id = $1`, [conversationId]);
    if (!conv) throw new HttpError(404, "not_found");
    const evidence = `ui:consent_form:${body.clientMessageId}`;
    const dup = await one<{ id: string }>(tx, `SELECT id FROM consents WHERE conversation_id = $1 AND evidence_ref = $2`, [conversationId, evidence]);
    const state: ConvState = { ...initialState(), ...conv.collected_fields_json };
    const channel = state.fields.preferred_channel?.value === "phone" ? "phone" : state.fields.email ? "email" : "any";
    if (!dup) {
      await tx.query(`INSERT INTO consents (tenant_id, conversation_id, purpose, channel, granted, notice_version, evidence_ref) VALUES ($1,$2,'inquiry',$3,$4,$5,$6)`, [a.tenantId, conversationId, channel, body.inquiry, a.broker.noticeVersion, evidence]);
      // Marketing is recorded separately and only counts if inquiry contact was also allowed (C10).
      await tx.query(`INSERT INTO consents (tenant_id, conversation_id, purpose, channel, granted, notice_version, evidence_ref) VALUES ($1,$2,'marketing','any',$3,$4,$5)`, [a.tenantId, conversationId, body.inquiry && body.marketing, a.broker.noticeVersion, evidence]);
    }
    const out = applyConsent(state, body.inquiry, body.marketing, a.broker);
    await tx.query(`UPDATE conversations SET collected_fields_json=$2, state=$3, pending_field=$4, last_seen_at=now() WHERE id=$1`, [conversationId, JSON.stringify(out.state), out.state.state, out.state.pending]);
    await syncLead(tx, a.tenantId, conversationId, out.state);
    if (!body.inquiry) await tx.query(`UPDATE outbox SET status='superseded', last_error_code='consent_withdrawn' WHERE status IN ('pending','retry') AND lead_id IN (SELECT id FROM leads WHERE conversation_id=$1)`, [conversationId]);
    const reply = out.reply;
    await tx.query(`INSERT INTO messages (tenant_id, conversation_id, role, content, model_metadata) VALUES ($1,$2,'assistant',$3,'{"source":"consent"}')`, [a.tenantId, conversationId, reply]);
    return { reply, ui: out.ui, language: out.state.locale, state: out.state.state, pending: out.state.pending, lead: await leadView(tx, conversationId) } as TurnView;
  }));
  if (view.lead.captured) ctx.waitUntil?.(processOutbox({ tenantId: a.tenantId, limit: 5 }).catch(() => {}));
  return json(view);
}

/** GET /api/chat/:conversationId/status — the widget shows "sent" only after a real CRM acknowledgement. */
export async function handleStatus(req: Request, conversationId: string): Promise<Response> {
  const claims = auth(req, conversationId);
  return withTenant(claims.t, async (tx) => {
    const lead = await leadView(tx, conversationId);
    const a = await one<{ public_email: string | null; public_phone: string | null }>(tx, `SELECT public_email, public_phone FROM broker_profiles`);
    return json({ lead, alternative: lead.syncStatus === "failed" || lead.syncStatus === "manual_review" ? { email: a?.public_email ?? null, phone: a?.public_phone ?? null } : null });
  });
}

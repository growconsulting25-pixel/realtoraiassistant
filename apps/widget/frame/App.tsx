import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api, ApiError, cid, type Bootstrap, type Turn, type UiAction } from "./api";
import { T, type Lang } from "./i18n";

interface Msg { id: string; role: "bot" | "user"; text: string; ui?: UiAction[] }
interface Persist { token: string; conv: string; messages: Msg[]; lang: Lang; exp: number }
type Init = { hostOrigin: string; path: string; language: Lang };
const SRC = "utilmo-ra";
const hex = (s: string | undefined, d: string) => (s && /^#[0-9a-fA-F]{6}$/.test(s) ? s : d);

export function App({ publicId, preview }: { publicId: string; preview: boolean }) {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [bootErr, setBootErr] = useState(false);
  const [init, setInit] = useState<Init | null>(null);
  const [lang, setLang] = useState<Lang>("fr");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [sess, setSess] = useState<{ token: string; conv: string; exp: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ code: string; retry?: () => void } | null>(null);
  const [lead, setLead] = useState<{ captured: boolean; syncStatus: string | null }>({ captured: false, syncStatus: null });
  const [alt, setAlt] = useState<{ email: string | null; phone: string | null } | null>(null);
  const [themeOverride, setThemeOverride] = useState<Partial<Bootstrap["theme"]>>({});
  const storeKey = `ra:${publicId}${preview ? ":preview" : ""}`;
  const t = T[lang];

  // 1. Branding, then the embedding page's origin (from the loader, verified by postMessage origin) or this page itself.
  useEffect(() => {
    api.bootstrap(publicId).then((b) => { setBoot(b); setLang(b.locale); }).catch(() => setBootErr(true));
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; path?: string; language?: string; theme?: Record<string, unknown> };
      if (!d || d.source !== SRC || e.source !== window.parent) return;
      if (d.type === "init") setInit({ hostOrigin: e.origin, path: typeof d.path === "string" ? d.path.slice(0, 500) : "/", language: d.language === "en" ? "en" : "fr" });
      if (d.type === "theme" && preview && e.origin === location.origin) setThemeOverride((d.theme ?? {}) as Partial<Bootstrap["theme"]>);
      if (d.type === "reset" && preview && e.origin === location.origin) reset();
    };
    window.addEventListener("message", onMsg);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && window.parent !== window && !preview) window.parent.postMessage({ source: SRC, type: "close" }, "*"); };
    window.addEventListener("keydown", onKey);
    if (preview) setInit({ hostOrigin: location.origin, path: "/preview", language: "fr" }); // dashboard preview (same origin, test conversation)
    else if (window.parent !== window) window.parent.postMessage({ source: SRC, type: "ready" }, "*"); // carries no data
    else setInit({ hostOrigin: location.origin, path: "/", language: "fr" }); // opened directly (sales demo link)
    return () => { window.removeEventListener("message", onMsg); window.removeEventListener("keydown", onKey); };
  }, []);

  // 2. Resume a conversation from this tab, or start a new one.
  useEffect(() => {
    if (!boot || !init || (!boot.available && !preview)) return;
    try {
      const p = JSON.parse(sessionStorage.getItem(storeKey) ?? "null") as Persist | null;
      if (p && p.exp > Date.now() + 60_000) { setSess({ token: p.token, conv: p.conv, exp: p.exp }); setMsgs(p.messages); setLang(p.lang); return; }
    } catch { /* storage unavailable */ }
    void start(init.language ?? boot.locale);
  }, [boot, init]);

  useEffect(() => {
    if (!sess) return;
    try { sessionStorage.setItem(storeKey, JSON.stringify({ ...sess, messages: msgs.slice(-60), lang } satisfies Persist)); } catch { /* */ }
  }, [sess, msgs, lang]);

  // 3. "Sent" is shown only once the CRM acknowledged; poll while the delivery is pending.
  useEffect(() => {
    if (!sess || !lead.captured || lead.syncStatus === "synced" || lead.syncStatus === "failed" || lead.syncStatus === "manual_review") return;
    let n = 0;
    const id = setInterval(async () => {
      if (++n > 40) return clearInterval(id);
      try { const s = await api.status(sess.conv, sess.token); setLead(s.lead); setAlt(s.alternative); } catch { /* keep polling */ }
    }, 3000);
    return () => clearInterval(id);
  }, [sess, lead.captured, lead.syncStatus]);

  async function start(l: Lang) {
    if (!init) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.session(publicId, { hostOrigin: init.hostOrigin, path: init.path, language: l, test: preview });
      setLang(r.language ?? l);
      setMsgs([{ id: cid(), role: "bot", text: r.reply, ui: r.ui }]);
      setLead({ captured: false, syncStatus: null }); setAlt(null);
      if (r.token) setSess({ token: r.token, conv: r.conversationId, exp: Date.now() + 2 * 3600_000 - 120_000 });
    } catch (e) { setErr({ code: e instanceof ApiError ? e.code : "error", retry: () => void start(l) }); }
    finally { setBusy(false); }
  }
  function reset() { try { sessionStorage.removeItem(storeKey); } catch { /* */ } setSess(null); setMsgs([]); void start(lang); }

  function apply(r: Turn) {
    if (r.language) setLang(r.language);
    setMsgs((m) => [...m.map((x) => ({ ...x, ui: undefined })), { id: cid(), role: "bot", text: r.reply, ui: r.ui }]);
    if (r.lead) setLead(r.lead);
  }

  async function send(body: { text?: string; action?: Record<string, unknown> }, echo: string | null, id = cid()) {
    if (!sess || busy) return;
    if (echo) setMsgs((m) => [...m.map((x) => ({ ...x, ui: undefined })), { id: cid(), role: "user", text: echo }]);
    setBusy(true); setErr(null);
    try { apply(await api.message(sess.conv, sess.token, { clientMessageId: id, ...body })); }
    catch (e) {
      const code = e instanceof ApiError ? e.code : "error";
      if (code === "invalid_session") return reset();
      setErr({ code, retry: () => void send(body, null, id) }); // same clientMessageId: the server replays, never double-processes
    } finally { setBusy(false); }
  }
  async function consent(inquiry: boolean, marketing: boolean) {
    if (!sess || busy) return;
    const id = cid();
    setBusy(true); setErr(null);
    try { apply(await api.consent(sess.conv, sess.token, { clientMessageId: id, inquiry, marketing })); }
    catch (e) { setErr({ code: e instanceof ApiError ? e.code : "error", retry: () => void consent(inquiry, marketing) }); }
    finally { setBusy(false); }
  }

  const th = { ...(boot?.theme ?? {}), ...themeOverride } as Bootstrap["theme"];
  const style = { "--p": hex(th.primaryColor, "#4c2b7b"), "--a": hex(th.accentColor, "#f47421"), "--tx": hex(th.textColor, "#1d2124"), "--bg": hex(th.backgroundColor, "#ffffff"), "--r": `${Math.min(32, Math.max(0, Number(th.radius ?? 18)))}px` } as Record<string, string>;

  if (bootErr || (boot && !boot.available && !preview)) return <div class="root unavailable" style={style}>{t.unavailable}</div>;
  return (
    <div class="root" style={style} lang={lang}>
      <Header boot={boot} th={th} lang={lang} t={t} preview={preview}
        onLang={(l) => { if (l !== lang) { setLang(l); void send({ action: { type: "set_language", language: l } }, null); } }}
        onReset={reset} onClose={() => window.parent.postMessage({ source: SRC, type: "close" }, "*")} />
      <Log msgs={msgs} busy={busy} t={t} lang={lang} onSend={send} onConsent={consent}
        suggest={(q) => (sess ? api.address(sess.conv, sess.token, q).then((r) => r.suggestions) : Promise.resolve([]))} />
      <Status lead={lead} alt={alt} boot={boot} t={t} />
      {err && <div class="err" role="alert">{err.code === "turn_in_progress" ? t.errBusy : err.code === "rate_limited" ? t.errRate : t.errGeneric}{err.retry && <button type="button" onClick={err.retry}>{t.retry}</button>}</div>}
      <Composer disabled={!sess || busy} t={t} onSend={(text) => send({ text }, text)} />
      <footer class="legal"><span>{t.aiNotice}</span>{boot?.broker.privacyUrl && <> · <a href={boot.broker.privacyUrl} target="_blank" rel="noopener noreferrer">{t.privacy}</a></>}</footer>
    </div>
  );
}

function Header({ boot, th, lang, t, preview, onLang, onReset, onClose }: { boot: Bootstrap | null; th: Bootstrap["theme"]; lang: Lang; t: (typeof T)[Lang]; preview: boolean; onLang: (l: Lang) => void; onReset: () => void; onClose: () => void }) {
  const img = th.avatarUrl || th.logoUrl;
  return (
    <header class="hd">
      <span class="av" aria-hidden="true">{img ? <img src={img} alt="" /> : <span>{(th.assistantName || "A").slice(0, 1)}</span>}</span>
      <div class="ht">
        <div class="ti">{th.assistantName || "Assistant"}</div>
        <div class="st">{preview ? t.preview : [boot?.broker.name, boot?.broker.agency].filter(Boolean).join(" · ")}</div>
      </div>
      <div class="lg" role="group" aria-label="Langue / Language">
        {(["fr", "en"] as const).map((l) => <button type="button" class={l === lang ? "on" : ""} aria-pressed={l === lang} onClick={() => onLang(l)}>{l.toUpperCase()}</button>)}
      </div>
      <button type="button" class="ib" aria-label={t.newConv} title={t.newConv} onClick={onReset}>↻</button>
      {window.parent !== window && !preview && <button type="button" class="ib" aria-label={t.close} onClick={onClose}>✕</button>}
    </header>
  );
}

type Suggest = (q: string) => Promise<{ text: string; key: string }[]>;
function Log({ msgs, busy, t, lang, onSend, onConsent, suggest }: { suggest: Suggest; msgs: Msg[]; busy: boolean; t: (typeof T)[Lang]; lang: Lang; onSend: (b: { action: Record<string, unknown> }, echo: string) => void; onConsent: (i: boolean, m: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs, busy]);
  return (
    <div class="log" ref={ref} role="log" aria-live="polite" aria-busy={busy}>
      {msgs.map((m) => (
        <div class={`row ${m.role}`} key={m.id}>
          <div class="col">
            <div class={`bub ${m.role}`}>{m.role === "user" && <span class="sr">{lang === "fr" ? "Vous : " : "You: "}</span>}{m.text}</div>
            {m.ui?.map((u) => <Action u={u} busy={busy} onSend={onSend} onConsent={onConsent} t={t} lang={lang} suggest={suggest} />)}
          </div>
        </div>
      ))}
      {busy && <div class="row bot"><div class="bub bot typing" aria-label={t.typing}><span /><span /><span /></div></div>}
    </div>
  );
}

function Action({ u, busy, onSend, onConsent, t, lang, suggest }: { suggest: Suggest; u: UiAction; lang: Lang; busy: boolean; onSend: (b: { action: Record<string, unknown> }, echo: string) => void; onConsent: (i: boolean, m: boolean) => void; t: (typeof T)[Lang] }) {
  if (u.type === "intent_buttons") return <div class="chips">{u.options.map((o) => <button type="button" class="chip" disabled={busy} onClick={() => onSend({ action: { type: "select_intent", intent: o.intent } }, o.label)}>{o.label}</button>)}</div>;
  if (u.type === "skip_button") return <div class="chips"><button type="button" class="chip ghost" disabled={busy} onClick={() => onSend({ action: { type: "skip" } }, u.label)}>{u.label}</button></div>;
  if (u.type === "choices") return <Choices u={u} busy={busy} onSend={onSend} />;
  if (u.type === "address_picker") return <AddressPicker u={u} busy={busy} onSend={onSend} suggest={suggest} lang={lang} />;
  if (u.type === "budget_slider") return <BudgetSlider u={u} busy={busy} onSend={onSend} lang={lang} />;
  if (u.type === "contact_alternative") return <ContactCard email={u.email} phone={u.phone} />;
  if (u.type === "consent_form") return <ConsentForm u={u} busy={busy} onConsent={onConsent} t={t} />;
  return null;
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Buttons, plus "Autre…" with a free-text field (and local suggestions for areas) where it makes sense. */
function Choices({ u, busy, onSend }: { u: Extract<UiAction, { type: "choices" }>; busy: boolean; onSend: (b: { action: Record<string, unknown> }, echo: string) => void }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  const sug = u.other?.suggestions && v.trim().length >= 2 ? u.other.suggestions.filter((s) => fold(s).includes(fold(v.trim()))).slice(0, 6) : [];
  const submit = (text: string) => { const t = text.trim(); if (t.length >= 2 && !busy) onSend({ action: { type: "answer", field: u.field, value: { other: t.slice(0, 60) } } }, t); };
  return (
    <div class="chips-wrap">
      <div class="chips" role="group">
        {u.options.map((o) => <button type="button" class="chip" disabled={busy} onClick={() => onSend({ action: { type: "answer", field: u.field, value: o.value } }, o.label)}>{o.label}</button>)}
        {u.other && !open && <button type="button" class="chip ghost" disabled={busy} onClick={() => setOpen(true)}>{u.other.label}</button>}
      </div>
      {u.other && open && (
        <form class="other" onSubmit={(e) => { e.preventDefault(); submit(v); }}>
          <input ref={ref} type="text" maxLength={60} placeholder={u.other.placeholder} aria-label={u.other.placeholder} value={v} onInput={(e) => setV((e.target as HTMLInputElement).value)} />
          <button type="submit" class="primary" disabled={busy || v.trim().length < 2}>{u.other.submitLabel}</button>
          {sug.length > 0 && <div class="chips other-sug">{sug.map((s) => <button type="button" class="chip" disabled={busy} onClick={() => submit(s)}>{s}</button>)}</div>}
        </form>
      )}
    </div>
  );
}

/** Address autocomplete backed by Adresses Québec (via our server). ARIA combobox pattern; keyboard: ↑ ↓ Enter Esc. */
function AddressPicker({ u, busy, onSend, suggest, lang }: { u: Extract<UiAction, { type: "address_picker" }>; busy: boolean; onSend: (b: { action: Record<string, unknown> }, echo: string) => void; suggest: Suggest; lang: Lang }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<{ text: string; key: string }[]>([]);
  const [active, setActive] = useState(-1);
  const [picked, setPicked] = useState<{ text: string; key: string } | null>(null);
  const [unit, setUnit] = useState("");
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    if (picked || q.trim().length < 4) { setItems([]); return; }
    const id = ++seq.current;
    const h = setTimeout(() => { setLoading(true); suggest(q.trim()).then((r) => { if (id === seq.current) { setItems(r); setActive(-1); } }).catch(() => {}).finally(() => { if (id === seq.current) setLoading(false); }); }, 250);
    return () => clearTimeout(h);
  }, [q, picked]);
  const choose = (s: { text: string; key: string }) => { setPicked(s); setItems([]); setQ(s.text); };
  const listId = `addr-${u.field}`;
  const fr = lang === "fr";
  return (
    <div class="addr">
      <input type="text" role="combobox" aria-expanded={items.length > 0} aria-controls={listId} aria-autocomplete="list" autoComplete="off"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} aria-label={u.placeholder} placeholder={u.placeholder} value={q} disabled={busy}
        onInput={(e) => { setPicked(null); setQ((e.target as HTMLInputElement).value); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && items.length) { e.preventDefault(); setActive((active + 1) % items.length); }
          else if (e.key === "ArrowUp" && items.length) { e.preventDefault(); setActive((active - 1 + items.length) % items.length); }
          else if (e.key === "Enter" && active >= 0 && items[active]) { e.preventDefault(); choose(items[active]); }
          else if (e.key === "Escape" && items.length) { e.stopPropagation(); setItems([]); }
        }} />
      {items.length > 0 && <ul id={listId} role="listbox" class="addr-list">{items.map((s, i) => (
        <li id={`${listId}-${i}`} role="option" aria-selected={i === active} class={i === active ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); choose(s); }}>{s.text}</li>))}</ul>}
      {!picked && q.trim().length >= 4 && !loading && !items.length && <div class="addr-hint">{fr ? "Aucune adresse trouvée. Vérifiez le numéro et le nom de la rue." : "No address found. Check the number and street name."}</div>}
      {picked && <>
        <div class="addr-ok">✓ {fr ? "Adresse trouvée dans le répertoire officiel" : "Address found in the official repository"}</div>
        <input type="text" class="addr-unit" maxLength={12} placeholder={u.unitLabel} aria-label={u.unitLabel} value={unit} onInput={(e) => setUnit((e.target as HTMLInputElement).value.replace(/[^\p{L}\d -]/gu, ""))} />
        <button type="button" class="primary" disabled={busy} onClick={() => onSend({ action: { type: "answer", field: u.field, value: { text: picked.text, key: picked.key, ...(unit.trim() ? { unit: unit.trim() } : {}) } } }, unit.trim() ? `${picked.text} (app. ${unit.trim()})` : picked.text)}>{fr ? "Confirmer l’adresse" : "Confirm address"}</button>
      </>}
      <div class="addr-src">{u.typeHint} {fr ? "Source :" : "Source:"} {u.source}</div>
    </div>
  );
}

function BudgetSlider({ u, busy, onSend, lang: l }: { lang: Lang; u: Extract<UiAction, { type: "budget_slider" }>; busy: boolean; onSend: (b: { action: Record<string, unknown> }, echo: string) => void }) {
  const [v, setV] = useState(u.initial);
  const lang = l === "en" ? "en-CA" : "fr-CA";
  const label = v >= u.max ? u.maxLabel : `${v.toLocaleString(lang)} $`;
  return (
    <div class="slider">
      <output class="sv" aria-live="polite">{label}</output>
      <input type="range" min={u.min} max={u.max} step={u.step} value={v} aria-label="Budget" aria-valuetext={label}
        onInput={(e) => setV(Number((e.target as HTMLInputElement).value))} />
      <div class="sr-scale" aria-hidden="true"><span>{`${(u.min / 1000).toLocaleString(lang)} k$`}</span><span>{u.maxLabel}</span></div>
      <button type="button" class="primary" disabled={busy} onClick={() => onSend({ action: { type: "answer", field: "budget", value: v } }, label)}>{u.confirmLabel}</button>
    </div>
  );
}

function ConsentForm({ u, busy, onConsent, t }: { u: Extract<UiAction, { type: "consent_form" }>; busy: boolean; onConsent: (i: boolean, m: boolean) => void; t: (typeof T)[Lang] }) {
  const [inq, setInq] = useState(false), [mkt, setMkt] = useState(false);
  return (
    <form class="consent" onSubmit={(e) => { e.preventDefault(); if (inq) onConsent(true, mkt); }}>
      <label><input type="checkbox" checked={inq} onChange={(e) => setInq((e.target as HTMLInputElement).checked)} /> <span>{u.inquiryLabel} <em>({t.required})</em></span></label>
      <label><input type="checkbox" checked={mkt} onChange={(e) => setMkt((e.target as HTMLInputElement).checked)} /> <span>{u.marketingLabel} <em>({t.optional})</em></span></label>
      {u.privacyUrl && <a href={u.privacyUrl} target="_blank" rel="noopener noreferrer" class="pv">{t.privacy}</a>}
      <div class="cbtn">
        <button type="submit" class="primary" disabled={busy || !inq}>{u.submitLabel}</button>
        <button type="button" class="chip ghost" disabled={busy} onClick={() => onConsent(false, false)}>{u.declineLabel}</button>
      </div>
    </form>
  );
}

function ContactCard({ email, phone }: { email: string | null; phone: string | null }) {
  if (!email && !phone) return null;
  return <div class="card">{phone && <a href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a>}{email && <a href={`mailto:${email}`}>{email}</a>}</div>;
}

function Status({ lead, alt, boot, t }: { lead: { captured: boolean; syncStatus: string | null }; alt: { email: string | null; phone: string | null } | null; boot: Bootstrap | null; t: (typeof T)[Lang] }) {
  if (!lead.captured || !lead.syncStatus) return null;
  if (lead.syncStatus === "synced") return <div class="ok" role="status">✓ {t.sent}{boot?.broker.name ? ` — ${boot.broker.name}` : ""}</div>;
  if (lead.syncStatus === "failed" || lead.syncStatus === "manual_review") return <div class="warn" role="status">{t.failed}<ContactCard email={alt?.email ?? boot?.broker.publicEmail ?? null} phone={alt?.phone ?? boot?.broker.publicPhone ?? null} /></div>;
  return <div class="pending" role="status">{t.sending}</div>;
}

function Composer({ disabled, t, onSend }: { disabled: boolean; t: (typeof T)[Lang]; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = () => { const v = text.trim(); if (!v || disabled) return; onSend(v); setText(""); if (ref.current) ref.current.style.height = "auto"; };
  return (
    <form class="cmp" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label class="sr" for="ra-input">{t.placeholder}</label>
      <textarea id="ra-input" ref={ref} rows={1} maxLength={2000} placeholder={t.placeholder} value={text}
        onInput={(e) => { const el = e.target as HTMLTextAreaElement; setText(el.value); el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 120) + "px"; }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } }} />
      <button type="submit" class="snd" aria-label={t.send} disabled={disabled || !text.trim()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13" /><path d="m22 2-7 20-4-9-9-4Z" /></svg>
      </button>
    </form>
  );
}

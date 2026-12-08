import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { intentLabel, L } from "../i18n";
import { ErrorBox, Field, ImagePicker, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

type Theme = { assistantName: string; primaryColor: string; accentColor: string; textColor: string; backgroundColor: string; logoUrl: string; avatarUrl: string; launcherLabelFr: string; launcherLabelEn: string; position: "right" | "left"; radius: number };
const ALL_INTENTS = ["buyer", "seller", "investor", "valuation", "visit", "rental", "talk_to_broker"];
const PRESETS: { name: string; p: string; a: string }[] = [
  { name: "Utilmo", p: "#4c2b7b", a: "#f47421" }, { name: L("Marine", "Navy"), p: "#1e3a5f", a: "#c9a227" }, { name: L("Sarcelle", "Teal"), p: "#0f5f5c", a: "#d9a441" },
  { name: L("Bordeaux", "Burgundy"), p: "#7a1f35", a: "#c8a165" }, { name: L("Ardoise", "Slate"), p: "#273444", a: "#e4572e" }, { name: L("Forêt", "Forest"), p: "#25533f", a: "#e0a458" },
];

/** Branding editor with a live preview: the real widget runs in an iframe in preview mode (test conversations only). */
export function Appearance({ role }: { role: Role }) {
  const { data, error, loading } = useAsync(() => api<{ publicId: string; status: string; theme: Theme; welcome: { fr: string; en: string }; enabledIntents: string[]; aiMode: "guided" | "smart"; aiAvailable: boolean }>("/dashboard/assistant"), []);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [welcome, setWelcome] = useState({ fr: "", en: "" });
  const [intents, setIntents] = useState<string[]>([]);
  const [aiMode, setAiMode] = useState<"guided" | "smart">("guided");
  const [check, setCheck] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => { if (data) { setTheme(data.theme); setWelcome(data.welcome); setIntents(data.enabledIntents); setAiMode(data.aiMode ?? "guided"); } }, [data]);
  useEffect(() => { if (theme) frame.current?.contentWindow?.postMessage({ source: "utilmo-ra", type: "theme", theme }, location.origin); }, [theme]);
  if (loading || !theme || !data) return <><ErrorBox error={error} /><Loading /></>;
  const canEdit = role === "admin" || role === "owner";
  const set = <K extends keyof Theme>(k: K, v: Theme[K]) => setTheme({ ...theme, [k]: v });
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api("/dashboard/assistant", { method: "PATCH", body: { theme, welcome_fr: welcome.fr, welcome_en: welcome.en, enabled_intents: intents, ai_mode: aiMode } });
      setToast(L("Apparence enregistrée.", "Appearance saved."));
      frame.current?.contentWindow?.postMessage({ source: "utilmo-ra", type: "reset" }, location.origin);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title={L("Apparence", "Appearance")} subtitle={L("Votre assistant, à vos couleurs. L’aperçu à droite utilise le vrai assistant (conversation de test, exclue des statistiques).", "Your assistant, your brand. The preview uses the real assistant (test conversation, excluded from statistics).")}
        actions={canEdit ? <button className="btn-primary" onClick={save} disabled={busy}>{L("Enregistrer", "Save")}</button> : undefined} />
      <ErrorBox error={err} />
      <div className="grid gap-6 lg:grid-cols-[1fr_400px]">
        <fieldset className="space-y-5" disabled={!canEdit}>
          <div className="card space-y-4 p-5">
            <h2 className="text-sm font-semibold">{L("Identité", "Identity")}</h2>
            <Field label={L("Nom de l’assistant", "Assistant name")}><input className="input" maxLength={40} value={theme.assistantName} onChange={(e) => set("assistantName", e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><span className="label">{L("Avatar (bulle et lanceur)", "Avatar (bubble and launcher)")}</span><ImagePicker round label={L("Téléverser", "Upload")} value={theme.avatarUrl} onChange={(v) => set("avatarUrl", v)} disabled={!canEdit} /></div>
              <div><span className="label">Logo</span><ImagePicker label={L("Téléverser", "Upload")} value={theme.logoUrl} onChange={(v) => set("logoUrl", v)} disabled={!canEdit} /></div>
            </div>
          </div>
          <div className="card space-y-4 p-5">
            <h2 className="text-sm font-semibold">{L("Couleurs", "Colours")}</h2>
            <div className="flex flex-wrap gap-2">{PRESETS.map((x) => (
              <button type="button" key={x.name} className="btn-secondary" onClick={() => setTheme({ ...theme, primaryColor: x.p, accentColor: x.a })}>
                <span className="h-4 w-4 rounded-full" style={{ background: x.p }} /><span className="-ml-3 h-4 w-4 rounded-full border-2 border-white" style={{ background: x.a }} />{x.name}
              </button>))}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              {([["primaryColor", L("Couleur principale", "Primary colour")], ["accentColor", L("Couleur d’accent (bouton envoyer)", "Accent colour (send button)")], ["textColor", L("Texte", "Text")], ["backgroundColor", L("Fond", "Background")]] as const).map(([k, label]) => (
                <Field key={k} label={label}><div className="flex gap-2"><input type="color" className="h-10 w-12 rounded border border-slate-300" value={theme[k]} onChange={(e) => set(k, e.target.value)} aria-label={label} />
                  <input className="input font-mono" value={theme[k]} pattern="#[0-9a-fA-F]{6}" onChange={(e) => set(k, e.target.value)} /></div></Field>))}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={L("Arrondi", "Corner radius")}><input type="range" min={0} max={28} value={theme.radius} onChange={(e) => set("radius", +e.target.value)} className="w-full" /></Field>
              <Field label={L("Position", "Position")}><select className="input" value={theme.position} onChange={(e) => set("position", e.target.value as "right" | "left")}><option value="right">{L("Droite", "Right")}</option><option value="left">{L("Gauche", "Left")}</option></select></Field>
            </div>
          </div>
          <div className="card space-y-3 p-5">
            <h2 className="text-sm font-semibold">{L("Intelligence de l’assistant", "Assistant intelligence")}</h2>
            {([["guided", L("Guidé", "Guided"), L("Questions à boutons et réponses que vous avez approuvées. Aucun coût d’IA.", "Button questions and answers you approved. No AI cost.")],
               ["smart", L("Intelligent (IA)", "Smart (AI)"), L("L’IA comprend les questions écrites librement et répond de façon naturelle, à partir de votre profil, de vos réponses et des réponses approuvées. Mêmes règles de sécurité : aucun chiffre inventé, pas de conseil juridique ou fiscal. Coût faible, déduit des crédits de la plateforme; repasse en mode guidé si le forfait mensuel est atteint.",
                 "AI understands free-form questions and answers naturally from your profile, your answers and approved answers. Same safety rules: no invented figures, no legal or tax advice. Low cost, from platform credits; falls back to guided mode when the monthly allowance is reached.")]] as const).map(([v, label, desc]) => (
              <label key={v} className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${aiMode === v ? "border-brand bg-brand/5" : "border-slate-200"}`}>
                <input type="radio" name="ai_mode" className="mt-1" checked={aiMode === v} onChange={() => setAiMode(v)} disabled={v === "smart" && !data.aiAvailable && aiMode !== "smart"} />
                <span><span className="block text-sm font-semibold">{label}</span><span className="block text-xs text-slate-500">{desc}</span></span>
              </label>))}
            {canEdit && <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-secondary" onClick={async () => { setCheck(L("Test en cours…", "Testing…")); try { const r = await api<{ ok: boolean; error?: string; ms?: number; model: string | null; aiMode: string }>("/dashboard/ai-check", { method: "POST" });
                setCheck(r.ok ? L(`✓ L’IA répond (${r.model}, ${r.ms} ms). Mode enregistré : ${r.aiMode === "smart" ? "Intelligent" : "Guidé"}.`, `✓ AI responds (${r.model}, ${r.ms} ms). Saved mode: ${r.aiMode}.`) : L(`✗ L’IA ne répond pas : ${r.error}`, `✗ AI not responding: ${r.error}`)); } catch (e) { setCheck((e as Error).message); } }}>{L("Tester l’IA", "Test AI")}</button>
              {check && <span className="text-xs">{check}</span>}
            </div>}
            {!data.aiAvailable && <p className="text-xs text-amber-700">{L("Le mode intelligent n’est pas encore activé sur la plateforme.", "Smart mode is not enabled on the platform yet.")}</p>}
          </div>
          <div className="card space-y-4 p-5">
            <h2 className="text-sm font-semibold">{L("Messages", "Messages")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={L("Bouton du lanceur (FR)", "Launcher label (FR)")}><input className="input" maxLength={40} value={theme.launcherLabelFr} onChange={(e) => set("launcherLabelFr", e.target.value)} /></Field>
              <Field label={L("Bouton du lanceur (EN)", "Launcher label (EN)")}><input className="input" maxLength={40} value={theme.launcherLabelEn} onChange={(e) => set("launcherLabelEn", e.target.value)} /></Field>
              <Field label={L("Message d’accueil (FR)", "Welcome message (FR)")} hint={L("Doit indiquer qu’il s’agit d’un assistant IA, pas d’un courtier. Vide = message par défaut.", "Must say it is an AI assistant, not a broker. Empty = default message.")}><textarea className="input min-h-24" maxLength={500} value={welcome.fr} onChange={(e) => setWelcome({ ...welcome, fr: e.target.value })} /></Field>
              <Field label={L("Message d’accueil (EN)", "Welcome message (EN)")}><textarea className="input min-h-24" maxLength={500} value={welcome.en} onChange={(e) => setWelcome({ ...welcome, en: e.target.value })} /></Field>
            </div>
            <div><span className="label">{L("Projets proposés aux visiteurs", "Projects offered to visitors")}</span>
              <div className="flex flex-wrap gap-3">{ALL_INTENTS.map((i) => (
                <label key={i} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={intents.includes(i)} onChange={(e) => setIntents(e.target.checked ? [...intents, i] : intents.filter((x) => x !== i))} />{intentLabel(i)}</label>))}</div>
            </div>
          </div>
        </fieldset>
        <div className="lg:sticky lg:top-6 lg:self-start">
          <div className="mb-2 flex items-center justify-between text-sm"><span className="font-semibold">{L("Aperçu en direct", "Live preview")}</span>
            <button className="text-xs font-semibold text-brand" onClick={() => frame.current?.contentWindow?.postMessage({ source: "utilmo-ra", type: "reset" }, location.origin)}>{L("Recommencer", "Restart")}</button></div>
          <div className="h-[620px] overflow-hidden rounded-2xl border border-slate-200 shadow-lg" style={{ borderRadius: theme.radius }}>
            <iframe ref={frame} title={L("Aperçu de l’assistant", "Assistant preview")} src={`/w/${data.publicId}?preview=1`} className="h-full w-full"
              onLoad={() => frame.current?.contentWindow?.postMessage({ source: "utilmo-ra", type: "theme", theme }, location.origin)} />
          </div>
        </div>
      </div>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

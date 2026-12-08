import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { L } from "../i18n";
import { ErrorBox, Field, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

type Partner = { type: "mortgage" | "notary" | "inspector" | "appraiser" | "other"; name: string; company?: string; phone?: string; email?: string; url?: string };
type AreaNote = { area: string; fr: string; en: string };
type P = { name: string; agency: string; licence_scope: string; bio_fr: string; bio_en: string; areas: string[]; public_email: string; public_phone: string; website: string; privacy_url: string; booking_url: string;
  commission_fr: string; commission_en: string; partners: Partner[]; area_notes: AreaNote[] };
const PTYPES: Record<Partner["type"], [string, string]> = { mortgage: ["Courtier hypothécaire", "Mortgage broker"], notary: ["Notaire", "Notary"], inspector: ["Inspecteur en bâtiment", "Building inspector"], appraiser: ["Évaluateur agréé", "Appraiser"], other: ["Autre", "Other"] };

export function BrokerProfile({ role }: { role: Role }) {
  const { data, error, loading } = useAsync(() => api<P>("/dashboard/profile"), []);
  const [p, setP] = useState<P | null>(null);
  const [areas, setAreas] = useState("");
  const [toast, setToast] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) { setP({ ...(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? ""])) as P), partners: data.partners ?? [], area_notes: data.area_notes ?? [] }); setAreas((data.areas ?? []).join(", ")); } }, [data]);
  if (loading || !p) return <><ErrorBox error={error} /><Loading /></>;
  const canEdit = role === "admin" || role === "owner";
  const set = (k: keyof P, v: string) => setP({ ...p, [k]: v });
  const save = async () => {
    setErr(null);
    const partners = p.partners.filter((x) => x.name.trim()).map((x) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== "" && v !== undefined)) as Partner);
    const area_notes = p.area_notes.filter((n) => n.area.trim());
    try { await api("/dashboard/profile", { method: "PATCH", body: { ...p, partners, area_notes, areas: areas.split(",").map((s) => s.trim()).filter(Boolean) } }); setToast(L("Profil enregistré.", "Profile saved.")); }
    catch (e) { setErr((e as Error).message); }
  };
  const input = (k: keyof P, label: string, hint?: string, type = "text") => (
    <Field label={label} hint={hint}><input className="input" type={type} value={p[k] as string} onChange={(e) => set(k, e.target.value)} /></Field>
  );
  return (
    <>
      <PageHeader title={L("Profil du courtier", "Broker profile")} subtitle={L("Ces informations sont utilisées par l’assistant (nom, secteurs) et affichées aux visiteurs (coordonnées publiques).", "Used by the assistant (name, areas) and shown to visitors (public contact details).")}
        actions={canEdit ? <button className="btn-primary" onClick={save}>{L("Enregistrer", "Save")}</button> : undefined} />
      <ErrorBox error={err} />
      <fieldset disabled={!canEdit} className="grid gap-5 lg:grid-cols-2">
        <div className="card space-y-4 p-5">
          {input("name", L("Nom affiché", "Display name"))}
          {input("agency", L("Agence", "Agency"))}
          {input("licence_scope", L("Permis (ex. courtier résidentiel)", "Licence (e.g. residential broker)"))}
          <Field label={L("Secteurs desservis", "Areas served")} hint={L("Séparés par des virgules. L’assistant reconnaît ces secteurs dans les messages.", "Comma-separated. The assistant recognizes these areas in messages.")}><input className="input" value={areas} onChange={(e) => setAreas(e.target.value)} /></Field>
        </div>
        <div className="card space-y-4 p-5">
          {input("public_email", L("Courriel public", "Public e-mail"), L("Affiché si la transmission au CRM échoue.", "Shown if delivery to the CRM fails."), "email")}
          {input("public_phone", L("Téléphone public", "Public phone"))}
          {input("website", L("Site web", "Website"), "https://…", "url")}
          {input("privacy_url", L("Politique de confidentialité", "Privacy policy"), L("Obligatoire avant l’activation. Lien affiché avec la demande de permission.", "Required before activation. Linked from the permission request."), "url")}
          {input("booking_url", L("Lien de prise de rendez-vous (facultatif)", "Booking link (optional)"), undefined, "url")}
        </div>
        <div className="card space-y-4 p-5 lg:col-span-2">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Bio (FR)"><textarea className="input min-h-28" maxLength={2000} value={p.bio_fr} onChange={(e) => set("bio_fr", e.target.value)} /></Field>
            <Field label="Bio (EN)"><textarea className="input min-h-28" maxLength={2000} value={p.bio_en} onChange={(e) => set("bio_en", e.target.value)} /></Field>
          </div>
        </div>
        <div className="card space-y-4 p-5 lg:col-span-2">
          <div><h2 className="text-sm font-semibold">{L("Réponses que l’assistant donnera", "Answers the assistant will give")}</h2>
            <p className="text-xs text-slate-500">{L("Ces réponses fonctionnent sans IA. L’assistant ne donne jamais de taux ou de chiffre que vous n’avez pas écrit ici.", "These answers work without AI. The assistant never gives a rate or figure you have not written here.")}</p></div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={L("Votre commission / rémunération (FR)", "Your commission / fees (FR)")} hint={L("Ex. : « Ma rémunération est prévue au contrat de courtage; je l’explique lors d’une première rencontre sans frais. » Laissez vide pour que l’assistant propose d’en discuter avec vous.", "Leave empty and the assistant will offer to discuss it with you.")}>
              <textarea className="input min-h-20" maxLength={600} value={p.commission_fr} onChange={(e) => set("commission_fr", e.target.value)} /></Field>
            <Field label={L("Votre commission / rémunération (EN)", "Your commission / fees (EN)")}><textarea className="input min-h-20" maxLength={600} value={p.commission_en} onChange={(e) => set("commission_en", e.target.value)} /></Field>
          </div>
        </div>
        <div className="card space-y-3 p-5 lg:col-span-2">
          <div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold">{L("Partenaires recommandés", "Recommended partners")}</h2>
            <p className="text-xs text-slate-500">{L("Proposés quand un client demande un courtier hypothécaire, un notaire, un inspecteur… ou n’est pas encore préapprouvé.", "Suggested when a client asks for a mortgage broker, notary, inspector… or is not pre-approved yet.")}</p></div>
            {canEdit && <button type="button" className="btn-secondary" onClick={() => setP({ ...p, partners: [...p.partners, { type: "mortgage", name: "" }] })}><Plus size={16} /> {L("Ajouter", "Add")}</button>}</div>
          {p.partners.map((x, i) => {
            const upd = (patch: Partial<Partner>) => setP({ ...p, partners: p.partners.map((y, j) => (j === i ? { ...y, ...patch } : y)) });
            return (
              <div key={i} className="grid gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-[180px_1fr_1fr_150px_1fr_auto]">
                <select className="input" value={x.type} onChange={(e) => upd({ type: e.target.value as Partner["type"] })} aria-label="Type">{Object.entries(PTYPES).map(([k, v]) => <option key={k} value={k}>{L(v[0], v[1])}</option>)}</select>
                <input className="input" placeholder={L("Nom", "Name")} value={x.name} maxLength={80} onChange={(e) => upd({ name: e.target.value })} />
                <input className="input" placeholder={L("Entreprise", "Company")} value={x.company ?? ""} maxLength={80} onChange={(e) => upd({ company: e.target.value })} />
                <input className="input" placeholder={L("Téléphone", "Phone")} value={x.phone ?? ""} maxLength={30} onChange={(e) => upd({ phone: e.target.value })} />
                <input className="input" placeholder={L("Courriel ou site (https://)", "E-mail or website (https://)")} value={x.email || x.url || ""} maxLength={120}
                  onChange={(e) => { const v = e.target.value; upd(v.startsWith("http") ? { url: v, email: "" } : { email: v, url: "" }); }} />
                {canEdit && <button type="button" className="btn-danger" aria-label={L("Retirer", "Remove")} onClick={() => setP({ ...p, partners: p.partners.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>}
              </div>);
          })}
          {!p.partners.length && <p className="text-sm text-slate-500">{L("Aucun partenaire. Sans partenaire, l’assistant propose que vous recontactiez le client.", "No partners. Without one, the assistant offers that you contact the client.")}</p>}
        </div>
        <div className="card space-y-3 p-5 lg:col-span-2">
          <div className="flex items-center justify-between"><div><h2 className="text-sm font-semibold">{L("Notes par secteur", "Notes by area")}</h2>
            <p className="text-xs text-slate-500">{L("Utilisées quand un client demande « quel est le meilleur secteur pour acheter ou investir ». Restez factuel : prix, demande locative, transport, services, projets. Jamais selon les gens qui y habitent.", "Used when a client asks which area is best to buy or invest in. Stay factual: prices, rental demand, transit, services, projects. Never based on who lives there.")}</p></div>
            {canEdit && <button type="button" className="btn-secondary" onClick={() => setP({ ...p, area_notes: [...p.area_notes, { area: "", fr: "", en: "" }] })}><Plus size={16} /> {L("Ajouter", "Add")}</button>}</div>
          {p.area_notes.map((n, i) => {
            const upd = (patch: Partial<AreaNote>) => setP({ ...p, area_notes: p.area_notes.map((y, j) => (j === i ? { ...y, ...patch } : y)) });
            return (
              <div key={i} className="grid gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-[160px_1fr_1fr_auto]">
                <input className="input" placeholder={L("Secteur", "Area")} value={n.area} maxLength={60} onChange={(e) => upd({ area: e.target.value })} />
                <textarea className="input min-h-16" placeholder={L("Note (FR)", "Note (FR)")} value={n.fr} maxLength={300} onChange={(e) => upd({ fr: e.target.value })} />
                <textarea className="input min-h-16" placeholder={L("Note (EN)", "Note (EN)")} value={n.en} maxLength={300} onChange={(e) => upd({ en: e.target.value })} />
                {canEdit && <button type="button" className="btn-danger" aria-label={L("Retirer", "Remove")} onClick={() => setP({ ...p, area_notes: p.area_notes.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>}
              </div>);
          })}
        </div>
      </fieldset>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

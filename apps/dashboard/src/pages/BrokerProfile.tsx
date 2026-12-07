import { useEffect, useState } from "react";
import { api } from "../api";
import { L } from "../i18n";
import { ErrorBox, Field, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

type P = { name: string; agency: string; licence_scope: string; bio_fr: string; bio_en: string; areas: string[]; public_email: string; public_phone: string; website: string; privacy_url: string; booking_url: string };

export function BrokerProfile({ role }: { role: Role }) {
  const { data, error, loading } = useAsync(() => api<P>("/dashboard/profile"), []);
  const [p, setP] = useState<P | null>(null);
  const [areas, setAreas] = useState("");
  const [toast, setToast] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) { setP(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? ""])) as P); setAreas((data.areas ?? []).join(", ")); } }, [data]);
  if (loading || !p) return <><ErrorBox error={error} /><Loading /></>;
  const canEdit = role === "admin" || role === "owner";
  const set = (k: keyof P, v: string) => setP({ ...p, [k]: v });
  const save = async () => {
    setErr(null);
    try { await api("/dashboard/profile", { method: "PATCH", body: { ...p, areas: areas.split(",").map((s) => s.trim()).filter(Boolean) } }); setToast(L("Profil enregistré.", "Profile saved.")); }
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
      </fieldset>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

import { useEffect, useState } from "react";
import { api } from "../api";
import { fieldLabel, L } from "../i18n";
import { ErrorBox, Field, fmtDate, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

type Mapping = { customFields: Record<string, string>; tagPrefix: string; workflow: string };
type R = { integration: null | { provider: string; secret: string | null; mapping_json: Partial<Mapping>; status: string; last_test_at: string | null; last_error_code: string | null }; defaults: Mapping; providers: { id: string; label: string; available: boolean; note?: string }[] };

export function Integration({ role }: { role: Role }) {
  const { data, error, loading, reload } = useAsync(() => api<R>("/dashboard/integration"), []);
  const [provider, setProvider] = useState("mock");
  const [secret, setSecret] = useState("");
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [toast, setToast] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    setProvider(data.integration?.provider ?? "mock");
    const m = data.integration?.mapping_json ?? {};
    setMapping({ ...data.defaults, ...m, customFields: { ...data.defaults.customFields, ...(m.customFields ?? {}) } });
  }, [data]);
  if (loading || !data || !mapping) return <><ErrorBox error={error} /><Loading /></>;
  const canEdit = role === "admin" || role === "owner";
  const i = data.integration;
  const save = async () => {
    setErr(null);
    try { await api("/dashboard/integration", { method: "PUT", body: { provider, ...(secret ? { secret } : {}), mapping } }); setSecret(""); setToast(L("Enregistré.", "Saved.")); reload(); }
    catch (e) { setErr((e as Error).message); }
  };
  const test = async () => {
    setErr(null);
    try { const r = await api<{ ok: boolean; category?: string }>("/dashboard/integration/test", { method: "POST" }); setToast(r.ok ? L("Connexion réussie.", "Connection OK.") : L(`Échec : ${r.category}`, `Failed: ${r.category}`)); reload(); }
    catch (e) { setErr((e as Error).message); }
  };
  const STATUS: Record<string, string> = { ok: "bg-emerald-100 text-emerald-800", error: "bg-red-100 text-red-700", untested: "bg-amber-100 text-amber-800", disabled: "bg-slate-100 text-slate-600" };
  return (
    <>
      <PageHeader title="Utilmo CRM" subtitle={L("Chaque lead autorisé est envoyé à votre CRM, qui déclenche vos courriels et textos automatisés. La clé n’est jamais réaffichée.", "Each permitted lead is sent to your CRM, which runs your automated e-mails and texts. The key is never shown again.")} />
      <ErrorBox error={err} />
      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        {L("La connexion directe à Utilmo CRM sera activée dès réception de la documentation de l’API. D’ici là, le « CRM simulé » permet de tester tout le parcours sans envoyer de données.", "The direct Utilmo CRM connection will be enabled once the API documentation is received. Until then, the “Mock CRM” lets you test the full flow without sending data.")}
      </div>
      <fieldset disabled={!canEdit} className="grid gap-5 lg:grid-cols-2">
        <div className="card space-y-4 p-5">
          <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">{L("Connexion", "Connection")}</h2>{i && <span className={`badge ${STATUS[i.status] ?? STATUS.untested}`}>{i.status}</span>}</div>
          <Field label={L("Fournisseur", "Provider")}>
            <select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {data.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{!p.available ? ` — ${p.note ?? L("bientôt", "coming soon")}` : ""}</option>)}
            </select>
          </Field>
          <Field label={L("Clé d’API", "API key")} hint={i?.secret ? L(`Clé enregistrée : ${i.secret}. Laissez vide pour la conserver.`, `Saved key: ${i.secret}. Leave empty to keep it.`) : undefined}>
            <input className="input font-mono" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={i?.secret ?? ""} />
          </Field>
          {i?.last_error_code && <p className="text-sm text-red-700">{L("Dernière erreur :", "Last error:")} {i.last_error_code}</p>}
          {i?.last_test_at && <p className="text-xs text-slate-500">{L("Dernier test :", "Last test:")} {fmtDate(i.last_test_at)}</p>}
          <div className="flex gap-2"><button className="btn-primary" onClick={save}>{L("Enregistrer", "Save")}</button>{i && <button className="btn-secondary" onClick={test}>{L("Tester la connexion", "Test connection")}</button>}</div>
        </div>
        <div className="card space-y-4 p-5">
          <h2 className="text-sm font-semibold">{L("Correspondance des champs", "Field mapping")}</h2>
          <p className="text-xs text-slate-500">{L("Nom des champs personnalisés dans votre CRM. Seuls ces champs sont envoyés.", "Custom field names in your CRM. Only these fields are sent.")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.keys(mapping.customFields).map((k) => (
              <Field key={k} label={fieldLabel(k)}><input className="input font-mono" value={mapping.customFields[k]} onChange={(e) => setMapping({ ...mapping, customFields: { ...mapping.customFields, [k]: e.target.value } })} /></Field>))}
            <Field label={L("Préfixe des étiquettes", "Tag prefix")}><input className="input font-mono" value={mapping.tagPrefix} onChange={(e) => setMapping({ ...mapping, tagPrefix: e.target.value })} /></Field>
            <Field label={L("Automatisation de bienvenue", "Welcome automation")} hint={L("Déclenchée une seule fois par nouveau lead.", "Triggered once per new lead.")}><input className="input font-mono" value={mapping.workflow} onChange={(e) => setMapping({ ...mapping, workflow: e.target.value })} /></Field>
          </div>
        </div>
      </fieldset>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

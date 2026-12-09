import { useEffect, useState } from "react";
import { api } from "../api";
import { fieldLabel, intentLabel, L } from "../i18n";
import { ErrorBox, Field, fmtDate, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

type Utilmo = { actionPlan?: string; funnelId?: string; smsFunnelId?: string; notify?: boolean; source?: string; types?: Record<string, string> };
type Mapping = { customFields: Record<string, string>; tagPrefix: string; workflow: string; utilmo?: Utilmo };
const TYPE_INTENTS = ["buyer", "seller", "investor", "valuation", "visit", "rental"] as const;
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
      {provider === "utilmo" ? (
        <div className="mb-4 space-y-1 rounded-lg border border-brand/20 bg-brand/5 p-3 text-sm">
          <b>{L("Brancher Utilmo CRM en 3 étapes", "Connect Utilmo CRM in 3 steps")}</b>
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>{L("Dans Utilmo : Profil → Webhook interne, copiez votre lien (https://app.utilmo.com/webhook/…).", "In Utilmo: Profile → Internal webhook, copy your link (https://app.utilmo.com/webhook/…).")}</li>
            <li>{L("Collez-le ci-dessous, enregistrez, puis « Tester la connexion » (aucun lead n’est créé par le test).", "Paste it below, save, then “Test connection” (the test creates no lead).")}</li>
            <li>{L("Facultatif : indiquez vos plans d’action et campagnes Utilmo pour l’accueil automatique des nouveaux leads.", "Optional: enter your Utilmo action plans and campaigns for automatic follow-up of new leads.")}</li>
          </ol>
        </div>
      ) : (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {L("CRM simulé : sert à tester tout le parcours sans envoyer de données. Choisissez « Utilmo CRM (webhook) » pour brancher votre vrai compte.", "Mock CRM: tests the full flow without sending data. Choose “Utilmo CRM (webhook)” to connect your real account.")}
        </div>
      )}
      <fieldset disabled={!canEdit} className="grid gap-5 lg:grid-cols-2">
        <div className="card space-y-4 p-5">
          <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">{L("Connexion", "Connection")}</h2>{i && <span className={`badge ${STATUS[i.status] ?? STATUS.untested}`}>{i.status}</span>}</div>
          <Field label={L("Fournisseur", "Provider")}>
            <select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {data.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>{p.label}{!p.available ? ` — ${p.note ?? L("bientôt", "coming soon")}` : ""}</option>)}
            </select>
          </Field>
          <Field label={provider === "utilmo" ? L("Lien webhook Utilmo", "Utilmo webhook link") : L("Clé d’API", "API key")} hint={i?.secret ? L(`Clé enregistrée : ${i.secret}. Laissez vide pour la conserver.`, `Saved key: ${i.secret}. Leave empty to keep it.`) : undefined}>
            <input className="input font-mono" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={i?.secret ?? (provider === "utilmo" ? "https://app.utilmo.com/webhook/…" : "")} />
          </Field>
          {i?.last_error_code && <p className="text-sm text-red-700">{L("Dernière erreur :", "Last error:")} {i.last_error_code}</p>}
          {i?.last_test_at && <p className="text-xs text-slate-500">{L("Dernier test :", "Last test:")} {fmtDate(i.last_test_at)}</p>}
          <div className="flex gap-2"><button className="btn-primary" onClick={save}>{L("Enregistrer", "Save")}</button>{i && <button className="btn-secondary" onClick={test}>{L("Tester la connexion", "Test connection")}</button>}</div>
        </div>
        {provider === "utilmo" ? (
        <div className="card space-y-4 p-5">
          <h2 className="text-sm font-semibold">{L("Réglages Utilmo", "Utilmo settings")}</h2>
          <p className="text-xs text-slate-500">{L("Envoyés selon la documentation du webhook Utilmo. Nom, courriel, téléphone, langue, résumé du projet, consentement, adresse et propriété visée sont toujours transmis.", "Sent as documented by Utilmo’s webhook. Name, e-mail, phone, language, project summary, consent, address and property are always sent.")}</p>
          {(() => { const u = mapping.utilmo ?? {}; const setU = (patch: Partial<Utilmo>) => setMapping({ ...mapping, utilmo: { ...u, ...patch } }); return (<>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={L("Plans d’action (ID, séparés par des virgules)", "Action plans (IDs, comma-separated)")} hint={L("Envoyés une seule fois, au premier envoi du lead.", "Sent once, with the lead’s first delivery.")}>
                <input className="input font-mono" value={u.actionPlan ?? ""} placeholder="123,456" onChange={(e) => setU({ actionPlan: e.target.value.replace(/[^\d,]/g, "") })} /></Field>
              <Field label={L("Source du lead", "Lead source")}><input className="input" value={u.source ?? ""} placeholder="Assistant IA" maxLength={60} onChange={(e) => setU({ source: e.target.value })} /></Field>
              <Field label={L("Campagne courriel (funnel_id)", "E-mail campaign (funnel_id)")} hint={L("Seulement si le client a accepté le marketing.", "Only if the client accepted marketing.")}>
                <input className="input font-mono" value={u.funnelId ?? ""} onChange={(e) => setU({ funnelId: e.target.value.replace(/\D/g, "") })} /></Field>
              <Field label={L("Campagne texto (sms_funnel_id)", "SMS campaign (sms_funnel_id)")} hint={L("Seulement si le client a accepté le marketing.", "Only if the client accepted marketing.")}>
                <input className="input font-mono" value={u.smsFunnelId ?? ""} onChange={(e) => setU({ smsFunnelId: e.target.value.replace(/\D/g, "") })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={u.notify !== false} onChange={(e) => setU({ notify: e.target.checked })} /> {L("Avertir le courtier à chaque nouveau lead (noty)", "Notify the broker for each new lead (noty)")}</label>
            <div><span className="label">{L("Type de lead Utilmo par projet (facultatif)", "Utilmo lead type per project (optional)")}</span>
              <p className="mb-2 text-xs text-slate-500">{L("Nom ou numéro du type (ex. buyer ou 1). Pour un type personnalisé, l’ID de la page Types personnalisés.", "Type name or number (e.g. buyer or 1). For a custom type, the ID from the Custom Types page.")}</p>
              <div className="grid gap-2 sm:grid-cols-3">{TYPE_INTENTS.map((k) => (
                <Field key={k} label={intentLabel(k)}><input className="input font-mono" maxLength={40} value={u.types?.[k] ?? ""} onChange={(e) => setU({ types: { ...(u.types ?? {}), [k]: e.target.value } })} /></Field>))}</div>
            </div>
          </>); })()}
        </div>
      ) : (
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
      )}
      </fieldset>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

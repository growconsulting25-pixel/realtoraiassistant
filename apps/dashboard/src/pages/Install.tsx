import { useState } from "react";
import { CheckCircle2, Copy, Trash2 } from "lucide-react";
import { api } from "../api";
import { L } from "../i18n";
import { Empty, ErrorBox, Field, fmtDate, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

export function Install({ role, staff }: { role: Role; staff?: boolean }) {
  const a = useAsync(() => api<{ publicId: string; status: string }>("/dashboard/assistant"), []);
  const d = useAsync(() => api<{ items: { id: string; hostname: string; verified_at: string | null; txt_name: string; txt_value: string }[] }>("/dashboard/domains"), []);
  const ob = useAsync(() => api<{ steps: { id: string; done: boolean }[] }>("/dashboard/onboarding"), []);
  const [host, setHost] = useState("");
  const [toast, setToast] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  if (!a.data) return <><ErrorBox error={a.error} /><Loading /></>;
  const canEdit = role === "admin" || role === "owner";
  const snippet = `<script src="${location.origin}/widget.js" data-assistant="${a.data.publicId}" async></script>`;
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => setToast(L("Copié.", "Copied.")));
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setErr(null); try { await fn(); if (ok) setToast(ok); d.reload(); a.reload(); ob.reload(); } catch (e) { setErr((e as Error).message); } };
  const missing = (ob.data?.steps ?? []).filter((s) => !s.done && s.id !== "activate" && s.id !== "crm" && s.id !== "test").map((s) => s.id);
  return (
    <>
      <PageHeader title={L("Installation", "Installation")} subtitle={L("Ajoutez une seule ligne à votre site. L’assistant ne s’affiche que sur vos domaines vérifiés.", "Add one line to your website. The assistant only loads on your verified domains.")} />
      <ErrorBox error={err} />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="card space-y-3 p-5">
          <h2 className="text-sm font-semibold">1. {L("Code à coller avant </body>", "Code to paste before </body>")}</h2>
          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{snippet}</pre>
          <button className="btn-secondary" onClick={() => copy(snippet)}><Copy size={16} /> {L("Copier", "Copy")}</button>
          <p className="text-xs text-slate-500">{L("Fonctionne avec WordPress, Wix, Squarespace et tout site qui accepte du HTML. Pour un affichage intégré dans une page, ajoutez data-target=\"#id-de-l-element\".", "Works with WordPress, Wix, Squarespace and any site that accepts HTML. To embed in a page, add data-target=\"#element-id\".")}</p>
        </div>
        <div className="card space-y-3 p-5">
          <h2 className="text-sm font-semibold">2. {L("Domaines autorisés", "Allowed domains")}</h2>
          {canEdit && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("/dashboard/domains", { body: { hostname: host } }).then(() => setHost(""))); }}>
            <input className="input" placeholder="monsite.com" value={host} onChange={(e) => setHost(e.target.value)} aria-label={L("Domaine", "Domain")} /><button className="btn-primary">{L("Ajouter", "Add")}</button></form>}
          {d.loading && !d.data ? <Loading /> : !d.data?.items.length ? <Empty>{L("Aucun domaine.", "No domains.")}</Empty> : (
            <ul className="divide-y divide-slate-100">{d.data.items.map((x) => (
              <li key={x.id} className="space-y-2 py-3 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="font-semibold">{x.hostname}</span>
                  {x.verified_at ? <span className="badge bg-emerald-100 text-emerald-800"><CheckCircle2 size={12} className="mr-1" />{L("Vérifié", "Verified")} {fmtDate(x.verified_at)}</span> : <span className="badge bg-amber-100 text-amber-800">{L("Non vérifié", "Not verified")}</span>}</div>
                {!x.verified_at && <div className="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900">
                  <b>{L("Le plus simple :", "Easiest:")}</b> {L("collez le code (étape 1) sur votre site, publiez, puis cliquez « Vérifier l’installation ».", "paste the code (step 1) on your site, publish, then click “Check installation”.")}
                </div>}
                {!x.verified_at && <details className="rounded-lg bg-slate-50 p-3 text-xs"><summary className="cursor-pointer font-semibold">{L("Autre méthode : enregistrement DNS (pour les techniciens)", "Other method: DNS record (for technical users)")}</summary>
                  <p className="my-2">{L("Ajoutez cet enregistrement DNS TXT chez votre registraire, puis cliquez sur Vérifier (DNS) :", "Add this DNS TXT record at your registrar, then click Verify (DNS):")}</p>
                  <div className="grid grid-cols-[60px_1fr] gap-1 font-mono"><span>{L("Nom", "Name")}</span><span className="break-all">{x.txt_name}</span><span>{L("Valeur", "Value")}</span><span className="break-all">{x.txt_value}</span></div>
                </details>}
                {canEdit && <div className="flex gap-2">
                  {!x.verified_at && <button className="btn-primary" onClick={() => run(async () => { const r = await api<{ verified: boolean; reason: string | null }>(`/dashboard/domains/${x.id}/check-install`, { method: "POST" });
                    if (!r.verified) throw new Error(r.reason === "redirect_to_other_site" ? L("Votre site redirige vers un autre domaine : ajoutez plutôt ce domaine-là.", "Your site redirects to another domain: add that one instead.")
                      : L("Le code n’a pas été trouvé sur la page d’accueil. Vérifiez qu’il est publié (pas seulement en brouillon), puis réessayez.", "The code was not found on the home page. Make sure it is published, then try again.")); }, L("Domaine vérifié.", "Domain verified."))}>{L("Vérifier l’installation", "Check installation")}</button>}
                  {!x.verified_at && <button className="btn-secondary" onClick={() => run(async () => { const r = await api<{ verified: boolean }>(`/dashboard/domains/${x.id}/verify`, { method: "POST" }); if (!r.verified) throw new Error(L("Enregistrement introuvable. La propagation DNS peut prendre jusqu’à quelques heures.", "Record not found. DNS propagation can take a few hours.")); }, L("Domaine vérifié.", "Domain verified."))}>{L("Vérifier (DNS)", "Verify (DNS)")}</button>}
                  {!x.verified_at && staff && <button className="btn-secondary" onClick={() => run(() => api(`/dashboard/domains/${x.id}/approve`, { method: "POST" }), L("Domaine approuvé.", "Domain approved."))}>{L("Approuver (Utilmo)", "Approve (Utilmo)")}</button>}
                  <button className="btn-danger" onClick={() => run(() => api(`/dashboard/domains/${x.id}`, { method: "DELETE" }))}><Trash2 size={14} /></button>
                </div>}
              </li>))}</ul>)}
        </div>
        <div className="card space-y-3 p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold">3. {L("Activation", "Activation")}</h2>
          <p className="text-sm">{L("Statut actuel :", "Current status:")} <b>{a.data.status === "active" ? L("Actif", "Active") : a.data.status === "paused" ? L("En pause", "Paused") : L("Brouillon", "Draft")}</b></p>
          {missing.length > 0 && a.data.status !== "active" && <p className="text-sm text-amber-700">{L("Recommandé avant l’activation : ", "Recommended before activation: ")}{missing.join(", ")}</p>}
          {canEdit && <div className="flex gap-2">
            {a.data.status !== "active" && <button className="btn-primary" onClick={() => run(() => api("/dashboard/assistant", { method: "PATCH", body: { status: "active" } }), L("Assistant activé.", "Assistant activated."))}>{L("Activer", "Activate")}</button>}
            {a.data.status === "active" && <button className="btn-secondary" onClick={() => run(() => api("/dashboard/assistant", { method: "PATCH", body: { status: "paused" } }), L("Assistant mis en pause.", "Assistant paused."))}>{L("Mettre en pause", "Pause")}</button>}
          </div>}
        </div>
      </div>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

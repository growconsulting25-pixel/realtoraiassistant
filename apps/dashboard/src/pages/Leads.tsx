import { Fragment, useState } from "react";
import { Download, RefreshCw, Trash2 } from "lucide-react";
import { api, download } from "../api";
import { fieldLabel, INTENT_LABEL, intentLabel, L, valueLabel } from "../i18n";
import { Empty, ErrorBox, fmtDate, Loading, Modal, PageHeader, PriorityBadge, QualBadge, SyncBadge, Toast, useAsync } from "../ui";
import type { Role } from "../main";

const qs = () => new URLSearchParams(location.hash.split("?")[1] ?? "");

export function Leads({ id, role }: { id?: string; role: Role }) {
  const init = qs();
  const [f, setF] = useState({ q: init.get("q") ?? "", intent: init.get("intent") ?? "", status: init.get("status") ?? "", sync: init.get("sync") ?? "" });
  const [page, setPage] = useState(0);
  const params = new URLSearchParams(Object.entries({ ...f, page: String(page) }).filter(([, v]) => v));
  const { data, error, loading, reload } = useAsync(() => api(`/dashboard/leads?${params}`), [params.toString()]);
  const [toast, setToast] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Leads" subtitle={L("Visiteurs ayant donné leurs coordonnées et leur permission d’être recontactés.", "Visitors who shared contact details and permission to be contacted.")}
        actions={role === "owner" || role === "admin" ? <button className="btn-secondary" onClick={() => download("/dashboard/leads/export.csv", "leads.csv").catch((e) => setToast(e.message))}><Download size={16} /> CSV</button> : undefined} />
      <div className="card mb-4 grid gap-3 p-4 md:grid-cols-4">
        <input className="input" placeholder={L("Rechercher (nom, courriel, résumé)", "Search (name, e-mail, summary)")} value={f.q} onChange={(e) => { setPage(0); setF({ ...f, q: e.target.value }); }} aria-label={L("Rechercher", "Search")} />
        <select className="input" value={f.intent} onChange={(e) => { setPage(0); setF({ ...f, intent: e.target.value }); }} aria-label={L("Projet", "Project")}>
          <option value="">{L("Tous les projets", "All projects")}</option>{Object.keys(INTENT_LABEL).map((k) => <option key={k} value={k}>{intentLabel(k)}</option>)}
        </select>
        <select className="input" value={f.status} onChange={(e) => { setPage(0); setF({ ...f, status: e.target.value }); }} aria-label={L("Qualification", "Qualification")}>
          <option value="">{L("Toute qualification", "Any qualification")}</option><option value="qualified">{L("Qualifié", "Qualified")}</option><option value="partial">{L("Partiel", "Partial")}</option>
        </select>
        <select className="input" value={f.sync} onChange={(e) => { setPage(0); setF({ ...f, sync: e.target.value }); }} aria-label="CRM">
          <option value="">{L("Tout statut CRM", "Any CRM status")}</option><option value="synced">{L("Transmis", "Sent")}</option><option value="pending">{L("En attente", "Pending")}</option><option value="failed">{L("Échec", "Failed")}</option><option value="manual_review">{L("À vérifier", "Needs review")}</option>
        </select>
      </div>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : (
        <div className="card overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50"><tr><th className="th">{L("Nom", "Name")}</th><th className="th">Contact</th><th className="th">{L("Projet", "Project")}</th><th className="th">{L("Résumé", "Summary")}</th><th className="th">CRM</th><th className="th">{L("Reçu", "Received")}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.items ?? []).map((l: any) => (
                <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => (location.hash = `#/leads/${l.id}`)}>
                  <td className="td font-semibold"><a href={`#/leads/${l.id}`} className="hover:text-brand">{l.name}</a><div className="mt-1 flex gap-1"><QualBadge s={l.qualification_status} />{l.priority && <PriorityBadge />}</div></td>
                  <td className="td text-slate-600">{l.normalized_email}<div>{l.normalized_phone}</div></td>
                  <td className="td">{(l.intents ?? []).map(intentLabel).join(", ")}</td>
                  <td className="td max-w-md text-slate-600">{l.summary}</td>
                  <td className="td"><SyncBadge s={l.sync_status} />{l.conflict_reason && <div className="mt-1 text-xs text-orange-700">{L("Conflit de contact", "Contact conflict")}</div>}</td>
                  <td className="td whitespace-nowrap text-slate-500">{fmtDate(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.items?.length && <Empty>{L("Aucun lead pour l’instant. Installez l’assistant sur votre site pour commencer.", "No leads yet. Install the assistant on your website to get started.")}</Empty>}
          <div className="flex justify-between border-t border-slate-100 p-3 text-sm">
            <button className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>←</button>
            <button className="btn-secondary" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>→</button>
          </div>
        </div>
      )}
      {id && <LeadDetail id={id} role={role} onClose={() => { location.hash = "#/leads"; reload(); }} onToast={setToast} />}
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

function LeadDetail({ id, role, onClose, onToast }: { id: string; role: Role; onClose: () => void; onToast: (m: string) => void }) {
  const { data, error, reload } = useAsync(() => api(`/dashboard/leads/${id}`), [id]);
  const l = data?.lead;
  const retry = async () => { await api(`/dashboard/leads/${id}/retry`, { method: "POST" }); onToast(L("Nouvelle tentative programmée.", "Retry scheduled.")); setTimeout(reload, 1500); };
  const erase = async () => {
    if (!confirm(L("Supprimer définitivement ce lead, sa conversation et ses consentements ? Cette action est journalisée et irréversible. Le contact déjà transmis à Utilmo CRM doit être supprimé dans le CRM.", "Permanently delete this lead, its conversation and consents? This is logged and cannot be undone. A contact already sent to Utilmo CRM must be deleted in the CRM."))) return;
    await api(`/dashboard/leads/${id}`, { method: "DELETE" }); onToast(L("Lead supprimé.", "Lead deleted.")); onClose();
  };
  return (
    <Modal title={l?.name ?? "Lead"} onClose={onClose} wide>
      <ErrorBox error={error} />
      {l && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2"><QualBadge s={l.qualification_status} />{l.priority && <PriorityBadge />}<SyncBadge s={l.sync_status} /></div>
            <p className="text-slate-700">{l.summary}</p>
            <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5">
              <dt className="text-slate-500">{L("Courriel", "E-mail")}</dt><dd className="col-span-2">{l.normalized_email ?? "—"}</dd>
              <dt className="text-slate-500">{L("Téléphone", "Phone")}</dt><dd className="col-span-2">{l.normalized_phone ?? "—"}</dd>
              <dt className="text-slate-500">{L("Langue", "Language")}</dt><dd className="col-span-2">{l.language?.toUpperCase()}</dd>
              <dt className="text-slate-500">{L("Projet", "Project")}</dt><dd className="col-span-2">{(l.intents ?? []).map(intentLabel).join(", ")}</dd>
              {Object.entries(l.project_json ?? {}).filter(([k]) => !k.endsWith("_verified")).map(([k, v]) => <Fragment key={k}><dt className="text-slate-500">{fieldLabel(k)}</dt><dd className="col-span-2">{valueLabel(k, v)}
                {l.project_json?.[`${k}_verified`] && <span className="badge ml-2 bg-emerald-100 text-emerald-800" title="Adresses Québec">✓ {L("Adresse vérifiée", "Verified address")}</span>}</dd></Fragment>)}
              <dt className="text-slate-500">ID CRM</dt><dd className="col-span-2 font-mono text-xs">{l.crm_contact_id ?? "—"}</dd>
            </dl>
            <a className="text-sm font-semibold text-brand" href={`#/conversations/${l.conversation_id}`}>{L("Voir la conversation →", "View conversation →")}</a>
          </div>
          <div className="space-y-4">
            <section><h3 className="label">{L("Consentements", "Consents")}</h3>
              <ul className="space-y-1 text-sm">{(data.consents ?? []).map((c: any, i: number) => (
                <li key={i} className="flex justify-between gap-2"><span>{c.purpose === "inquiry" ? L("Être recontacté", "Be contacted") : L("Infolettre / marketing", "Newsletter / marketing")} — <b className={c.granted ? "text-emerald-700" : "text-red-700"}>{c.granted ? L("Oui", "Yes") : L("Non", "No")}</b></span><span className="text-xs text-slate-500">{L("avis", "notice")} {c.notice_version} · {fmtDate(c.recorded_at)}</span></li>))}</ul>
            </section>
            <section><h3 className="label">{L("Livraisons au CRM", "CRM deliveries")}</h3>
              <ul className="space-y-1 text-sm">{(data.deliveries ?? []).map((d: any) => (
                <li key={d.revision} className="flex justify-between gap-2"><span>rév. {d.revision} · {d.event_type} · <b>{d.status}</b>{d.last_error_code && <span className="text-red-700"> ({d.last_error_code})</span>}</span><span className="text-xs text-slate-500">{d.attempts} {L("essai(s)", "attempt(s)")}</span></li>))}</ul>
            </section>
            <div className="flex flex-wrap gap-2">
              {role !== "viewer" && ["failed", "manual_review"].includes(l.sync_status) && <button className="btn-secondary" onClick={retry}><RefreshCw size={16} /> {L("Réessayer l’envoi", "Retry delivery")}</button>}
              {(role === "owner" || role === "admin") && <button className="btn-danger" onClick={erase}><Trash2 size={16} /> {L("Supprimer (demande d’accès/effacement)", "Delete (access/erasure request)")}</button>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

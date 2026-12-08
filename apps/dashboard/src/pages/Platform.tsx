import { useState } from "react";
import { api, setTenant } from "../api";
import { InviteLink } from "./Team";
import { L } from "../i18n";
import { Empty, ErrorBox, Field, fmtDate, fmtNum, Loading, Modal, PageHeader, Toast, useAsync } from "../ui";

/** Utilmo staff: tenants, global knowledge review, CRM error queue (no personal data), usage, support access. */
export function Platform() {
  const [tab, setTab] = useState<"tenants" | "knowledge" | "crm" | "usage">("tenants");
  const tabs = [["tenants", L("Courtiers", "Brokers")], ["knowledge", L("Révision des réponses", "Answer review")], ["crm", L("Erreurs CRM", "CRM errors")], ["usage", L("Utilisation", "Usage")]] as const;
  return (
    <>
      <PageHeader title={L("Plateforme (Utilmo)", "Platform (Utilmo)")} subtitle={L("Réservé à l’équipe Utilmo. Aucune donnée personnelle des leads n’est affichée ici.", "Utilmo staff only. No lead personal data is shown here.")} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map(([id, label]) => <button key={id} className={tab === id ? "btn-primary" : "btn-secondary"} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === "tenants" && <Tenants />}{tab === "knowledge" && <GlobalKnowledge />}{tab === "crm" && <CrmErrors />}{tab === "usage" && <Usage />}
    </>
  );
}

function Tenants() {
  const { data, error, loading, reload } = useAsync(() => api("/admin/tenants"), []);
  const [create, setCreate] = useState(false);
  const [support, setSupport] = useState<{ id: string; name: string } | null>(null);
  const [reset, setReset] = useState(false);
  const [reinvite, setReinvite] = useState<{ id: string; name: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const patch = async (id: string, body: Record<string, unknown>) => { try { await api(`/admin/tenants/${id}`, { method: "PATCH", body }); reload(); } catch (e) { setToast((e as Error).message); } };
  if (loading && !data) return <Loading />;
  return (
    <>
      <ErrorBox error={error} />
      <div className="mb-3 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setReset(true)}>{L("Réinitialiser un mot de passe", "Reset a password")}</button><button className="btn-primary" onClick={() => setCreate(true)}>{L("Nouveau courtier", "New broker")}</button></div>
      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100">
          <thead className="bg-slate-50"><tr><th className="th">{L("Courtier", "Broker")}</th><th className="th">{L("Statut", "Status")}</th><th className="th">Assistant</th><th className="th">{L("Conv. / mois", "Conv. / month")}</th><th className="th">Leads</th><th className="th">{L("Erreurs CRM", "CRM errors")}</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">{(data?.items ?? []).map((t: any) => (
            <tr key={t.id}>
              <td className="td"><div className="font-semibold">{t.name}{t.is_demo && <span className="badge ml-2 bg-brand-accent/15 text-brand-accent">{L("démo", "demo")}</span>}</div><div className="text-xs text-slate-500">{t.slug} · {fmtDate(t.created_at)}</div></td>
              <td className="td"><select className="input w-auto py-1" value={t.status} onChange={(e) => patch(t.id, { status: e.target.value })}>{["trial", "active", "past_due", "suspended", "cancelled"].map((s) => <option key={s}>{s}</option>)}</select></td>
              <td className="td text-xs">{t.assistant_status}<div className="font-mono text-slate-500">{t.public_id}</div></td>
              <td className="td tabular-nums">{fmtNum(t.conversations_this_month)} / {fmtNum(t.conversation_allowance)}</td>
              <td className="td tabular-nums">{fmtNum(t.leads)}</td>
              <td className="td tabular-nums">{t.crm_errors ? <span className="font-semibold text-red-700">{t.crm_errors}</span> : 0}</td>
              <td className="td"><div className="flex gap-1"><button className="btn-secondary py-1" onClick={() => setReinvite({ id: t.id, name: t.name })}>{L("Inviter", "Invite")}</button>
                <button className="btn-secondary py-1" onClick={() => setSupport({ id: t.id, name: t.name })}>{L("Accès support", "Support access")}</button></div></td>
            </tr>))}</tbody>
        </table>
      </div>
      {create && <CreateTenant onClose={() => setCreate(false)} onDone={() => { setCreate(false); reload(); setToast(L("Courtier créé.", "Broker created.")); }} />}
      {support && <SupportAccess t={support} onClose={() => setSupport(null)} />}
      {reset && <LinkForm title={L("Réinitialiser un mot de passe", "Reset a password")} onClose={() => setReset(false)} reset
        make={(email) => api<{ url: string }>("/admin/reset-link", { body: { email } })} />}
      {reinvite && <LinkForm title={`${L("Inviter dans", "Invite to")} ${reinvite.name}`} onClose={() => setReinvite(null)} withRole
        make={(email, role) => api<{ url: string }>(`/admin/tenants/${reinvite.id}/invite`, { body: { email, role } })} />}
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

function CreateTenant({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: "", slug: "", locale: "fr", email: "", ownerName: "", allowance: 300 });
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const submit = async () => {
    setErr(null);
    try { const r = await api<{ inviteUrl: string }>("/admin/tenants", { body: { name: f.name, slug: f.slug, locale: f.locale, allowance: f.allowance, owner: { email: f.email, name: f.ownerName || undefined } } }); setLink(r.inviteUrl); }
    catch (e) { setErr((e as Error).message); }
  };
  if (link) return (
    <Modal title={L("Courtier créé", "Broker created")} onClose={onDone}>
      <InviteLink url={link} email={f.email} onCopied={() => {}} />
      <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={onDone}>{L("Terminé", "Done")}</button></div>
    </Modal>
  );
  return (
    <Modal title={L("Nouveau courtier", "New broker")} onClose={onClose}>
      <ErrorBox error={err} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={L("Nom du compte", "Account name")}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: f.slug || e.target.value.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") })} /></Field>
        <Field label="Slug"><input className="input font-mono" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} /></Field>
        <Field label={L("Courriel du propriétaire", "Owner e-mail")}><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={L("Nom du propriétaire", "Owner name")}><input className="input" value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} /></Field>
        <Field label={L("Conversations / mois", "Conversations / month")}><input className="input" type="number" min={0} value={f.allowance} onChange={(e) => setF({ ...f, allowance: +e.target.value })} /></Field>
        <Field label={L("Langue", "Language")}><select className="input" value={f.locale} onChange={(e) => setF({ ...f, locale: e.target.value })}><option value="fr">Français</option><option value="en">English</option></select></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>{L("Annuler", "Cancel")}</button><button className="btn-primary" onClick={submit}>{L("Créer", "Create")}</button></div>
    </Modal>
  );
}

function LinkForm({ title, onClose, make, reset, withRole }: { title: string; onClose: () => void; make: (email: string, role: string) => Promise<{ url: string }>; reset?: boolean; withRole?: boolean }) {
  const [email, setEmail] = useState(""), [role, setRole] = useState("owner"), [url, setUrl] = useState<string | null>(null), [err, setErr] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <ErrorBox error={err} />
      {url ? <InviteLink url={url} email={email} reset={reset} onCopied={() => {}} /> : (
        <div className="space-y-3">
          <Field label={L("Courriel", "E-mail")}><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {withRole && <Field label={L("Rôle", "Role")}><select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="owner">{L("Propriétaire", "Owner")}</option><option value="admin">{L("Administrateur", "Admin")}</option><option value="agent">{L("Adjoint(e)", "Assistant")}</option><option value="viewer">{L("Lecture seule", "Viewer")}</option></select></Field>}
          <div className="flex justify-end"><button className="btn-primary" disabled={!email.includes("@")} onClick={async () => { setErr(null); try { setUrl((await make(email, role)).url); } catch (e) { setErr((e as Error).message); } }}>{L("Créer le lien", "Create link")}</button></div>
        </div>)}
    </Modal>
  );
}

function SupportAccess({ t, onClose }: { t: { id: string; name: string }; onClose: () => void }) {
  const [reason, setReason] = useState(""), [minutes, setMinutes] = useState(30), [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setErr(null);
    try { await api("/admin/support-access", { body: { tenantId: t.id, reason, minutes } }); setTenant(t.id); location.hash = "#/overview"; location.reload(); }
    catch (e) { setErr((e as Error).message); }
  };
  return (
    <Modal title={`${L("Accès support", "Support access")} — ${t.name}`} onClose={onClose}>
      <ErrorBox error={err} />
      <p className="mb-3 text-sm text-slate-600">{L("L’accès est temporaire, justifié et journalisé dans le compte du courtier.", "Access is temporary, justified and logged in the broker’s account.")}</p>
      <div className="space-y-3">
        <Field label={L("Raison (billet, demande du courtier…)", "Reason (ticket, broker request…)")}><textarea className="input" minLength={10} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Field label={L("Durée", "Duration")}><select className="input" value={minutes} onChange={(e) => setMinutes(+e.target.value)}>{[15, 30, 60, 120].map((m) => <option key={m} value={m}>{m} min</option>)}</select></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={onClose}>{L("Annuler", "Cancel")}</button><button className="btn-primary" disabled={reason.trim().length < 10} onClick={submit}>{L("Ouvrir l’accès", "Open access")}</button></div>
    </Modal>
  );
}

function GlobalKnowledge() {
  const { data, error, loading, reload } = useAsync(() => api("/admin/knowledge"), []);
  const [pub, setPub] = useState<string | null>(null);
  const [f, setF] = useState({ reviewer: "", due: new Date(Date.now() + 180 * 86400_000).toISOString().slice(0, 10), verified: false });
  const [err, setErr] = useState<string | null>(null);
  if (loading && !data) return <Loading />;
  const groups = new Map<string, any[]>(); for (const r of data?.items ?? []) groups.set(r.paired_key, [...(groups.get(r.paired_key) ?? []), r]);
  const publish = async () => {
    setErr(null);
    try { await api(`/admin/knowledge/${pub}/publish`, { body: { reviewer: f.reviewer, review_due_at: new Date(f.due + "T00:00:00Z").toISOString(), source_verified: f.verified } }); setPub(null); reload(); }
    catch (e) { setErr((e as Error).message); }
  };
  return (
    <>
      <ErrorBox error={error} />
      <p className="mb-3 text-sm text-slate-600">{L("Les réponses globales sont importées « en révision ». Un réviseur qualifié doit confirmer chaque réponse réglementée et fixer une date de révision ; à l’échéance, l’assistant cesse de l’utiliser et dirige le visiteur vers un professionnel.", "Global answers are imported “in review”. A qualified reviewer must confirm each regulated answer and set a review date; when it lapses, the assistant stops using it and refers the visitor to a professional.")}</p>
      <div className="card divide-y divide-slate-100">{[...groups.entries()].map(([key, rows]) => {
        const fr = rows.find((r) => r.locale === "fr") ?? rows[0];
        const due = fr.review_due_at && new Date(fr.review_due_at) < new Date();
        return (
          <div key={key} className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap gap-1.5 text-xs">
                <span className="badge bg-slate-100 text-slate-600">{fr.topic}</span>
                <span className={`badge ${fr.status === "published" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{fr.status}</span>
                {fr.regulated && <span className="badge bg-brand/10 text-brand">{L("réglementé", "regulated")}</span>}
                {due && <span className="badge bg-red-100 text-red-700">{L("révision échue", "review overdue")}</span>}
                {fr.reviewer && <span className="text-slate-500">{fr.reviewer} · {fmtDate(fr.reviewed_at)}</span>}
              </div>
              <div className="font-semibold">{fr.question}</div><p className="mt-1 text-slate-600">{fr.answer}</p>
              {fr.source_url && <a className="text-xs text-brand" href={fr.source_url} target="_blank" rel="noreferrer">{fr.source_url}</a>}
            </div>
            <div className="flex gap-2">
              <button className="btn-primary" onClick={() => setPub(key)}>{fr.status === "published" ? L("Re-réviser", "Re-review") : L("Approuver et publier", "Approve and publish")}</button>
              {fr.status === "published" && <button className="btn-secondary" onClick={() => api(`/admin/knowledge/${key}/unpublish`, { method: "POST" }).then(reload)}>{L("Retirer", "Unpublish")}</button>}
            </div>
          </div>
        );
      })}{!groups.size && <Empty>—</Empty>}</div>
      {pub && (
        <Modal title={L("Approbation", "Approval")} onClose={() => setPub(null)}>
          <ErrorBox error={err} />
          <div className="space-y-3">
            <Field label={L("Réviseur (nom et titre)", "Reviewer (name and title)")}><input className="input" value={f.reviewer} onChange={(e) => setF({ ...f, reviewer: e.target.value })} /></Field>
            <Field label={L("Prochaine révision", "Next review")}><input className="input" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.verified} onChange={(e) => setF({ ...f, verified: e.target.checked })} /> {L("Source officielle vérifiée", "Official source verified")}</label>
          </div>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-secondary" onClick={() => setPub(null)}>{L("Annuler", "Cancel")}</button><button className="btn-primary" disabled={f.reviewer.trim().length < 3} onClick={publish}>{L("Publier", "Publish")}</button></div>
        </Modal>
      )}
    </>
  );
}

function CrmErrors() {
  const { data, error, loading } = useAsync(() => api("/admin/crm-errors"), []);
  if (loading && !data) return <Loading />;
  return (
    <div className="card overflow-x-auto"><ErrorBox error={error} />
      <table className="min-w-full divide-y divide-slate-100">
        <thead className="bg-slate-50"><tr><th className="th">{L("Courtier", "Broker")}</th><th className="th">Lead</th><th className="th">{L("Statut", "Status")}</th><th className="th">{L("Code", "Code")}</th><th className="th">{L("Essais", "Attempts")}</th><th className="th">{L("Mis à jour", "Updated")}</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{(data?.items ?? []).map((r: any) => (
          <tr key={r.id}><td className="td">{r.tenant}</td><td className="td font-mono text-xs">{String(r.lead_id).slice(0, 8)} · rév. {r.revision}</td><td className="td">{r.status}</td><td className="td font-mono text-xs">{r.last_error_code}</td><td className="td tabular-nums">{r.attempts}</td><td className="td text-slate-500">{fmtDate(r.updated_at)}</td></tr>))}</tbody>
      </table>
      {!data?.items?.length && <Empty>{L("Aucune erreur. 🎉", "No errors.")}</Empty>}
    </div>
  );
}

function Usage() {
  const { data, error, loading } = useAsync(() => api("/admin/usage"), []);
  if (loading && !data) return <Loading />;
  return (
    <div className="card overflow-x-auto"><ErrorBox error={error} />
      <table className="min-w-full divide-y divide-slate-100">
        <thead className="bg-slate-50"><tr><th className="th">{L("Mois", "Month")}</th><th className="th">{L("Courtier", "Broker")}</th><th className="th">Conversations</th><th className="th">{L("Appels IA", "AI calls")}</th><th className="th">{L("Replis", "Fallbacks")}</th><th className="th">{L("Jetons", "Tokens")}</th><th className="th">{L("Coût estimé", "Est. cost")}</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{(data?.items ?? []).map((r: any, i: number) => (
          <tr key={i}><td className="td">{String(r.month).slice(0, 7)}</td><td className="td">{r.name}</td><td className="td tabular-nums">{fmtNum(r.conversations)}</td><td className="td tabular-nums">{fmtNum(r.model_calls)}</td><td className="td tabular-nums">{fmtNum(r.fallbacks)}</td><td className="td tabular-nums">{fmtNum(Number(r.tokens))}</td><td className="td tabular-nums">{(Number(r.cost_micro_cad) / 1e6).toFixed(2)} $</td></tr>))}</tbody>
      </table>
      {!data?.items?.length && <Empty>—</Empty>}
    </div>
  );
}

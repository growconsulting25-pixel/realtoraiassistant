import { useState } from "react";
import { Copy, Trash2, UserPlus } from "lucide-react";
import { api } from "../api";
import { L } from "../i18n";
import { ErrorBox, Field, fmtDate, Loading, Modal, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

const ROLES: Record<Role, [string, string, string, string]> = {
  owner: ["Propriétaire", "Owner", "Tout, y compris le compte et l’équipe.", "Everything, including account and team."],
  admin: ["Administrateur", "Admin", "Réglages, CRM, installation, équipe (sauf propriétaires).", "Settings, CRM, installation, team (except owners)."],
  agent: ["Adjoint(e)", "Assistant", "Voit et gère les leads et les réponses.", "Sees and manages leads and answers."],
  viewer: ["Lecture seule", "Viewer", "Consulte les statistiques; coordonnées masquées.", "Views statistics; contact details hidden."],
};
const RANK: Record<Role, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 };

export function Team({ role }: { role: Role }) {
  const { data, error, loading, reload } = useAsync(() => api("/dashboard/team"), []);
  const [invite, setInvite] = useState(false), [email, setEmail] = useState(""), [newRole, setNewRole] = useState<Role>("agent");
  const [link, setLink] = useState<string | null>(null), [err, setErr] = useState<string | null>(null), [toast, setToast] = useState<string | null>(null);
  if (loading && !data) return <Loading />;
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); } catch (e) { setToast((e as Error).message); } };
  const send = async () => { setErr(null); try { const r = await api<{ url: string }>("/dashboard/team", { body: { email, role: newRole } }); setLink(r.url); reload(); } catch (e) { setErr((e as Error).message); } };
  return (
    <>
      <PageHeader title={L("Équipe", "Team")} subtitle={L("Invitez votre adjointe ou vos collègues. Chacun a son propre accès.", "Invite your assistant or colleagues. Everyone gets their own access.")}
        actions={<button className="btn-primary" onClick={() => { setInvite(true); setLink(null); setEmail(""); }}><UserPlus size={16} /> {L("Inviter", "Invite")}</button>} />
      <ErrorBox error={error} />
      <div className="card divide-y divide-slate-100">
        {(data?.members ?? []).map((m: any) => (
          <div key={m.user_id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <div><div className="font-semibold">{m.name || m.email}</div><div className="text-xs text-slate-500">{m.email} · {m.last_login_at ? L(`dernière connexion ${fmtDate(m.last_login_at)}`, `last sign-in ${fmtDate(m.last_login_at)}`) : L("jamais connecté", "never signed in")}</div></div>
            <div className="flex items-center gap-2">
              <select className="input w-auto" value={m.role} disabled={RANK[m.role as Role] > RANK[role]} onChange={(e) => act(() => api(`/dashboard/team/${m.user_id}`, { method: "PATCH", body: { role: e.target.value } }))} aria-label={L("Rôle", "Role")}>
                {(Object.keys(ROLES) as Role[]).filter((r) => RANK[r] <= RANK[role] || r === m.role).map((r) => <option key={r} value={r}>{L(ROLES[r][0], ROLES[r][1])}</option>)}
              </select>
              <button className="btn-danger" aria-label={L("Retirer", "Remove")} disabled={RANK[m.role as Role] > RANK[role]}
                onClick={() => confirm(L("Retirer cette personne de l’équipe ?", "Remove this person from the team?")) && act(() => api(`/dashboard/team/${m.user_id}`, { method: "DELETE" }))}><Trash2 size={14} /></button>
            </div>
          </div>))}
        {(data?.pending ?? []).map((p: any) => (
          <div key={p.email} className="flex items-center justify-between p-4 text-sm text-slate-500"><span>{p.email} · {L(ROLES[p.role as Role][0], ROLES[p.role as Role][1])}</span><span className="text-xs">{L("Invitation en attente jusqu’au", "Invitation pending until")} {fmtDate(p.expires_at)}</span></div>))}
      </div>
      {invite && (
        <Modal title={L("Inviter une personne", "Invite someone")} onClose={() => setInvite(false)}>
          <ErrorBox error={err} />
          {!link ? (
            <div className="space-y-3">
              <Field label={L("Courriel", "E-mail")}><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              <Field label={L("Rôle", "Role")}><select className="input" value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
                {(Object.keys(ROLES) as Role[]).filter((r) => RANK[r] <= RANK[role]).map((r) => <option key={r} value={r}>{L(ROLES[r][0], ROLES[r][1])} — {L(ROLES[r][2], ROLES[r][3])}</option>)}</select></Field>
              <div className="flex justify-end"><button className="btn-primary" disabled={!email.includes("@")} onClick={send}>{L("Créer le lien d’invitation", "Create invitation link")}</button></div>
            </div>
          ) : <InviteLink url={link} email={email} onCopied={() => setToast(L("Lien copié.", "Link copied."))} />}
        </Modal>
      )}
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

/** Shows a single-use link to copy and send (no e-mail service needed). */
export function InviteLink({ url, email, onCopied, reset }: { url: string; email: string; onCopied: () => void; reset?: boolean }) {
  return (
    <div className="space-y-3 text-sm">
      <p>{reset ? L(`Envoyez ce lien à ${email}. Il est valide 24 heures et ne fonctionne qu’une fois.`, `Send this link to ${email}. Valid 24 hours, single use.`)
        : L(`Envoyez ce lien à ${email} (courriel, texto…). Il est valide 7 jours et ne fonctionne qu’une fois. La personne choisira elle-même son mot de passe.`, `Send this link to ${email} (e-mail, text…). Valid 7 days, single use. They will choose their own password.`)}</p>
      <div className="flex gap-2"><input className="input font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Lien" />
        <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(url).then(onCopied)}><Copy size={16} /> {L("Copier", "Copy")}</button></div>
    </div>
  );
}

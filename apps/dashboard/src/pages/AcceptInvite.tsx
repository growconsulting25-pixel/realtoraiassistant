import { useEffect, useState } from "react";
import { api } from "../api";
import { L } from "../i18n";
import { ErrorBox, Field } from "../ui";

/** Opened from an invitation or password-reset link: /app/#/invite/<token>. */
export function AcceptInvite({ token, onDone }: { token: string; onDone: (tenantId: string | null) => void }) {
  const [info, setInfo] = useState<{ purpose: "invite" | "reset"; email: string; tenantName: string | null; needsNewPassword: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pw, setPw] = useState(""), [pw2, setPw2] = useState(""), [name, setName] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { api(`/auth/invite/${token}`).then(setInfo).catch((e) => setErr(e.message)); }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (info?.needsNewPassword && pw !== pw2) { setErr(L("Les deux mots de passe ne correspondent pas.", "Passwords do not match.")); return; }
    setBusy(true);
    try { const r = await api<{ tenantId: string | null }>(`/auth/invite/${token}`, { body: { password: pw, ...(name.trim() ? { name: name.trim() } : {}) } }); onDone(r.tenantId); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const title = info?.purpose === "reset" ? L("Nouveau mot de passe", "New password") : info?.tenantName ? L(`Bienvenue — ${info.tenantName}`, `Welcome — ${info.tenantName}`) : L("Invitation", "Invitation");
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <div className="flex items-center gap-2"><img src="/brand/utilmo-logo_2024.png" alt="Utilmo" className="h-8" /><span className="rounded bg-brand-accent/10 px-1.5 py-0.5 text-[11px] font-bold text-brand-accent">{L("IMMOBILIER", "REAL ESTATE")}</span></div>
        <h1 className="text-lg font-semibold">{title}</h1>
        <ErrorBox error={err} />
        {info && <>
          <p className="text-sm text-slate-600">{info.needsNewPassword
            ? L(`Choisissez votre mot de passe pour ${info.email}.`, `Choose your password for ${info.email}.`)
            : L(`Vous avez déjà un compte (${info.email}). Entrez votre mot de passe pour accepter l’invitation.`, `You already have an account (${info.email}). Enter your password to accept.`)}</p>
          {info.purpose === "invite" && info.needsNewPassword && <Field label={L("Votre nom", "Your name")}><input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} /></Field>}
          <Field label={L("Mot de passe", "Password")} hint={info.needsNewPassword ? L("12 caractères min., majuscule, minuscule et chiffre.", "12+ characters, upper and lower case and a digit.") : undefined}>
            <input className="input" type="password" autoComplete={info.needsNewPassword ? "new-password" : "current-password"} value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
          {info.needsNewPassword && <Field label={L("Confirmer le mot de passe", "Confirm password")}><input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required /></Field>}
          <button className="btn-primary w-full justify-center" disabled={busy}>{info.purpose === "reset" ? L("Enregistrer et se connecter", "Save and sign in") : L("Accepter et se connecter", "Accept and sign in")}</button>
        </>}
        {!info && !err && <p className="text-sm text-slate-500">{L("Chargement…", "Loading…")}</p>}
      </form>
    </div>
  );
}

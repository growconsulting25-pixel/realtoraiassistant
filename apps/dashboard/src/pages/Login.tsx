import { useEffect, useState } from "react";
import { api } from "../api";
import { L } from "../i18n";
import { ErrorBox, Field } from "../ui";

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [token, setToken] = useState("");
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  const [needsToken, setNeedsToken] = useState(true);
  useEffect(() => { api<{ needsSetup: boolean; needsToken?: boolean }>("/auth/setup-status").then((r) => { setSetup(r.needsSetup); setNeedsToken(r.needsToken !== false); }).catch(() => {}); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (setup) await api("/auth/setup", { body: { token, email, password } });
      await api("/auth/login", { body: { email, password } });
      onLoggedIn();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <div className="flex items-center gap-2"><img src="/brand/utilmo-logo_2024.png" alt="Utilmo" className="h-8" /><span className="rounded bg-brand-accent/10 px-1.5 py-0.5 text-[11px] font-bold text-brand-accent">{L("IMMOBILIER", "REAL ESTATE")}</span></div>
        <h1 className="text-lg font-semibold">{setup ? L("Configuration initiale", "Initial setup") : L("Connexion", "Sign in")}</h1>
        {setup && <p className="text-sm text-slate-500">{L("Créez le premier compte administrateur de la plateforme.", "Create the first platform admin account.")}</p>}
        <ErrorBox error={err} />
        {setup && needsToken && <Field label={L("Jeton de configuration", "Setup token")}><input className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} required /></Field>}
        <Field label={L("Courriel", "E-mail")}><input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label={L("Mot de passe", "Password")} hint={setup ? L("12 caractères min., majuscule, minuscule et chiffre.", "12+ characters, upper and lower case and a digit.") : undefined}>
          <input className="input" type="password" autoComplete={setup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <button className="btn-primary w-full justify-center" disabled={busy}>{setup ? L("Créer et se connecter", "Create and sign in") : L("Se connecter", "Sign in")}</button>
      </form>
    </div>
  );
}

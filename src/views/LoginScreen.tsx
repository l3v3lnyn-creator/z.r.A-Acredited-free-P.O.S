import { useState } from "react";
import type { AuthState } from "../hooks/useAuth";
import { Spinner } from "../components/Spinner";

export function LoginScreen({ auth }: { auth: AuthState }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [storeName, setStoreName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");

    if (mode === "signup") {
      const res = await auth.signUp(email, password, fullName, storeName);
      if (!res.ok) {
        setError(res.error ?? "Failed to create your account");
      } else if (res.needsEmailConfirmation) {
        setNotice("Account created. Check your email to confirm it, then sign in.");
        setMode("login");
      }
    } else {
      const res = await auth.signIn(email, password);
      if (!res.ok) setError(res.error ?? "Sign in failed");
    }
    setBusy(false);
  };

  return (
    <div className="flex h-[100dvh]">
      {/* Left branding panel */}
      <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-[#0b211b] p-10 lg:flex">
        <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: "radial-gradient(700px 400px at 15% 20%, rgba(44,138,98,0.35), transparent 65%), radial-gradient(520px 360px at 90% 80%, rgba(184,138,68,0.22), transparent 62%)" }} />
        <div className="pointer-events-none absolute inset-0 opacity-[0.035]" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.8) 1px, transparent 1px)", backgroundSize: "64px 64px" }} />
        <div className="pointer-events-none absolute -bottom-24 -right-16 h-80 w-80 rounded-full bg-accent-500/15 blur-3xl" />

        <div className="relative z-10 flex items-center gap-3 text-white">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-accent-200 to-accent-500 text-brand-950 shadow-gold ring-1 ring-white/30">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>
          </div>
          <div>
            <p className="font-display text-lg font-bold leading-tight tracking-[-0.02em]">Lusaka POS</p>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Cloud retail &amp; restaurant POS</p>
          </div>
        </div>

        <div className="relative z-10 max-w-md">
          <p className="eyebrow text-accent-300">One login. Your own store.</p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-[1.08] tracking-[-0.04em] text-white">Run your business on your own isolated workspace.</h1>
          <p className="mt-4 text-sm leading-relaxed text-white/55">Create an account, open your store, and invite your own team. Products, sales, inventory, staff, and settings are private to each store — even though everyone shares the same secure platform.</p>
          <div className="mt-7 flex flex-wrap gap-2">
            {["Your own store", "Your own team", "Isolated data", "ZRA optional"].map((tag) => (
              <span key={tag} className="chip border border-white/10 bg-white/[0.06] text-white/70 backdrop-blur-sm">{tag}</span>
            ))}
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-4 text-[11px] font-medium text-white/35">
          <span>Built for Zambia</span>
          <span className="h-1 w-1 rounded-full bg-accent-400" />
          <span>Secure multi-store platform</span>
        </div>
      </div>

      {/* Right form panel */}
      <div className="flex w-full items-start justify-center overflow-y-auto bg-mesh-lux px-4 py-8 lg:w-1/2 lg:items-center">
        <div className="w-full max-w-sm animate-slide-up">
          {/* Mobile logo */}
          <div className="mb-7 text-center lg:hidden">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-accent-200 to-accent-500 text-brand-950 shadow-gold ring-1 ring-white/50">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>
            </div>
            <h1 className="font-display text-xl font-bold tracking-[-0.03em] text-ink-900">Lusaka POS</h1>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-400">Cloud retail &amp; restaurant POS</p>
          </div>

          <div className="card-flat p-6 sm:p-8">
            <p className="eyebrow">Secure access</p>
            <h2 className="mt-1.5 font-display text-2xl font-bold tracking-[-0.035em] text-ink-900">
              {mode === "login" ? "Welcome back" : "Create your store"}
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              {mode === "login"
                ? "Sign in to your account to continue"
                : "Open a new store and become its administrator"}
            </p>

            <div className="mb-5 mt-6 flex rounded-xl border border-ink-200/60 bg-ink-50/80 p-1">
              <button
                type="button"
                onClick={() => { setMode("login"); setError(""); setNotice(""); }}
                className={`flex-1 rounded-lg py-2 text-[13px] font-semibold transition-all ${mode === "login" ? "bg-white text-ink-900 shadow-card" : "text-ink-500 hover:text-ink-700"}`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => { setMode("signup"); setError(""); setNotice(""); }}
                className={`flex-1 rounded-lg py-2 text-[13px] font-semibold transition-all ${mode === "signup" ? "bg-white text-ink-900 shadow-card" : "text-ink-500 hover:text-ink-700"}`}
              >
                Create store
              </button>
            </div>

            {notice && (
              <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">
                {notice}
              </div>
            )}

            <form onSubmit={submit} className="space-y-3">
              {mode === "signup" && (
                <>
                  <div>
                    <label className="label">Your full name</label>
                    <input className="input" type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Doe" required />
                  </div>
                  <div>
                    <label className="label">Store name</label>
                    <input className="input" type="text" value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="Jane's Supermarket" required />
                  </div>
                </>
              )}
              <div>
                <label className="label">Email</label>
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@store.com" required autoFocus />
              </div>
              <div>
                <label className="label">Password</label>
                <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={6} />
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>
                  {error}
                </div>
              )}

              <button className="btn-primary w-full py-2.5" disabled={busy}>
                {busy ? <Spinner size={16} /> : null}
                {mode === "signup" ? "Create account & store" : "Sign in"}
              </button>
            </form>
          </div>

          <p className="mt-4 text-center text-xs text-ink-400">Secured by Supabase Auth</p>
        </div>
      </div>
    </div>
  );
}

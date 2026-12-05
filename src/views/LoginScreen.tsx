import { useState } from "react";
import type { AuthState } from "../hooks/useAuth";
import { Spinner } from "../components/Spinner";

const FEATURES = [
  { icon: "cart", label: "Fast checkout" },
  { icon: "box", label: "Live inventory" },
  { icon: "shield", label: "ZRA smart invoicing" },
  { icon: "phone", label: "Mobile money" },
];

function FeatureIcon({ name }: { name: string }) {
  const common = "width=16 height=16 viewBox=0 0 24 24 fill=none stroke=currentColor strokeWidth=2 strokeLinecap=round strokeLinejoin=round";
  switch (name) {
    case "cart": return <svg {...{ width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" }}><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>;
    case "box": return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></svg>;
    case "shield": return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" /><path d="m9 12 2 2 4-4" /></svg>;
    case "phone": return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="2" width="14" height="20" rx="2" /><path d="M12 18h.01" /></svg>;
    default: return null;
  }
}

export function LoginScreen({ auth }: { auth: AuthState }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
        {/* Background layers */}
        <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: "radial-gradient(700px 400px at 15% 20%, rgba(44,138,98,0.35), transparent 65%), radial-gradient(520px 360px at 90% 80%, rgba(184,138,68,0.22), transparent 62%)" }} />
        <div className="pointer-events-none absolute inset-0 opacity-[0.035]" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.8) 1px, transparent 1px)", backgroundSize: "64px 64px" }} />

        {/* Floating orbs */}
        <div className="animate-env-aurora pointer-events-none absolute -bottom-24 -right-16 h-80 w-80 rounded-full bg-accent-500/15 blur-3xl" />
        <div className="animate-env-aurora-slow pointer-events-none absolute top-20 right-1/3 h-64 w-64 rounded-full bg-brand-500/10 blur-3xl" />
        <div className="animate-env-particle pointer-events-none absolute top-1/2 left-1/4 h-3 w-3 rounded-full bg-accent-400/40" />
        <div className="animate-env-particle pointer-events-none absolute bottom-1/3 right-1/4 h-2 w-2 rounded-full bg-brand-300/40" style={{ animationDelay: "2s" }} />

        {/* Logo */}
        <div className="relative z-10 flex items-center gap-3 text-white animate-env-pop">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-accent-200 to-accent-500 text-brand-950 shadow-gold ring-1 ring-white/30 transition-transform duration-300 hover:scale-110">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>
          </div>
          <div>
            <p className="font-display text-lg font-bold leading-tight tracking-[-0.02em]">Lusaka POS</p>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Cloud retail &amp; restaurant POS</p>
          </div>
        </div>

        {/* Hero text */}
        <div className="relative z-10 max-w-md animate-env-pop" style={{ animationDelay: "100ms" }}>
          <p className="eyebrow text-accent-300">One login. Your own store.</p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-[1.08] tracking-[-0.04em] text-white">Run your business on your own isolated workspace.</h1>
          <p className="mt-4 text-sm leading-relaxed text-white/55">Create an account, open your store, and invite your own team. Products, sales, inventory, staff, and settings are private to each store — even though everyone shares the same secure platform.</p>

          {/* Feature highlights */}
          <div className="mt-7 grid grid-cols-2 gap-2.5">
            {FEATURES.map((f, i) => (
              <div
                key={f.label}
                className="animate-env-pop flex items-center gap-2.5 rounded-xl border border-white/8 bg-white/[0.04] px-3 py-2.5 backdrop-blur-sm transition hover:border-white/15 hover:bg-white/[0.07]"
                style={{ animationDelay: `${200 + i * 80}ms` }}
              >
                <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500/20 to-accent-500/20 text-accent-300">
                  <FeatureIcon name={f.icon} />
                </span>
                <span className="text-xs font-medium text-white/75">{f.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex items-center gap-4 text-[11px] font-medium text-white/35 animate-env-pop" style={{ animationDelay: "500ms" }}>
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
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-accent-200 to-accent-500 text-brand-950 shadow-gold ring-1 ring-white/50 animate-env-pop">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>
            </div>
            <h1 className="font-display text-xl font-bold tracking-[-0.03em] text-ink-900">Lusaka POS</h1>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-400">Cloud retail &amp; restaurant POS</p>
          </div>

          <div className="card-flat p-6 sm:p-8 animate-env-pop" style={{ animationDelay: "150ms" }}>
            <p className="eyebrow">Secure access</p>
            <h2 className="mt-1.5 font-display text-2xl font-bold tracking-[-0.035em] text-ink-900">
              {mode === "login" ? "Welcome back" : "Create your store"}
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              {mode === "login"
                ? "Sign in to your account to continue"
                : "Open a new store and become its administrator"}
            </p>

            {/* Tab switcher with sliding indicator */}
            <div className="relative mb-5 mt-6 flex rounded-xl border border-ink-200/60 bg-ink-50/80 p-1">
              <div
                className="absolute top-1 bottom-1 rounded-lg bg-white shadow-card transition-all duration-300 ease-out"
                style={{ left: mode === "login" ? "0.25rem" : "50%", width: "calc(50% - 0.25rem)" }}
              />
              <button
                type="button"
                onClick={() => { setMode("login"); setError(""); setNotice(""); }}
                className={`relative z-10 flex-1 rounded-lg py-2 text-[13px] font-semibold transition-colors duration-200 ${mode === "login" ? "text-ink-900" : "text-ink-500 hover:text-ink-700"}`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => { setMode("signup"); setError(""); setNotice(""); }}
                className={`relative z-10 flex-1 rounded-lg py-2 text-[13px] font-semibold transition-colors duration-200 ${mode === "signup" ? "text-ink-900" : "text-ink-500 hover:text-ink-700"}`}
              >
                Create store
              </button>
            </div>

            {notice && (
              <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 animate-env-pop">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0"><path d="m5 12 5 5L20 7" /></svg>
                {notice}
              </div>
            )}

            <form onSubmit={submit} className="space-y-3" key={mode}>
              {mode === "signup" && (
                <>
                  <div className="animate-env-pop">
                    <label className="label">Your full name</label>
                    <input className="input" type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Doe" required />
                  </div>
                  <div className="animate-env-pop" style={{ animationDelay: "50ms" }}>
                    <label className="label">Store name</label>
                    <input className="input" type="text" value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="Jane's Supermarket" required />
                  </div>
                </>
              )}
              <div className="animate-env-pop" style={{ animationDelay: mode === "signup" ? "100ms" : "0ms" }}>
                <label className="label">Email</label>
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@store.com" required autoFocus />
              </div>
              <div className="animate-env-pop" style={{ animationDelay: mode === "signup" ? "150ms" : "50ms" }}>
                <label className="label" htmlFor="login-password">Password</label>
                <div className="relative">
                  <input
                    id="login-password"
                    className="input pr-11"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    minLength={6}
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    title={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-xl text-ink-400 transition hover:text-ink-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400/60"
                  >
                    {showPassword ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                        <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                        <path d="M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                        <path d="m2 2 20 20" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 animate-env-pop">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0"><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></svg>
                  {error}
                </div>
              )}

              <button className="btn-primary w-full py-2.5 transition-transform active:scale-[0.98]" disabled={busy}>
                {busy ? <Spinner size={16} /> : null}
                {mode === "signup" ? "Create account & store" : "Sign in"}
              </button>
            </form>
          </div>

          <p className="mt-4 text-center text-xs text-ink-400 animate-env-pop" style={{ animationDelay: "300ms" }}>Secured by Supabase Auth</p>
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import type { AuthState } from "../hooks/useAuth";
import { Spinner } from "../components/Spinner";

export function OnboardingScreen({ auth }: { auth: AuthState }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await auth.createStore(name);
    if (!res.ok) setError(res.error ?? "Could not create your store");
    setBusy(false);
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-mesh-lux px-4 py-10">
      <div className="w-full max-w-md animate-slide-up">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-accent-200 to-accent-500 text-brand-950 shadow-gold ring-1 ring-white/50">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>
          </div>
          <div>
            <p className="font-display text-lg font-bold leading-tight tracking-[-0.02em] text-ink-900">Lusaka POS</p>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-400">Cloud retail &amp; restaurant POS</p>
          </div>
        </div>

        <div className="card-flat p-6 sm:p-8">
          <p className="eyebrow">Welcome, {auth.user?.fullName || "there"}</p>
          <h1 className="mt-1.5 font-display text-2xl font-bold tracking-[-0.035em] text-ink-900">Create your first store</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">
            Your account is ready. Give your store a name to open its private workspace. You will be its administrator and can invite managers, cashiers, and viewers afterwards.
          </p>

          <form onSubmit={submit} className="mt-5 space-y-3">
            <div>
              <label className="label">Store name</label>
              <input
                className="input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane's Supermarket"
                required
                autoFocus
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
                {error}
              </div>
            )}

            <button className="btn-primary w-full py-2.5" disabled={busy}>
              {busy ? <Spinner size={16} /> : null}
              Create store
            </button>
          </form>

          <button
            type="button"
            onClick={() => auth.signOut()}
            className="mt-4 w-full text-center text-xs font-medium text-ink-400 transition hover:text-ink-600"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

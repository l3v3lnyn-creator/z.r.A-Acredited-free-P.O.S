import { useEffect, useState } from "react";
import { Spinner } from "./Spinner";

interface LockScreenProps {
  user: { fullName: string; email: string; role: string };
  minutes: number;
  onUnlock: (password: string) => Promise<{ ok: boolean; error?: string }>;
  onSignOut: () => void;
}

/** Covers the app after inactivity and asks the signed-in user to confirm. */
export function LockScreen({ user, minutes, onUnlock, onSignOut }: LockScreenProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Clear a stale error as soon as the user starts typing again.
  useEffect(() => {
    if (error) setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [password]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onUnlock(password);
      if (!result.ok) setError(result.error ?? "Incorrect password");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unlock");
    } finally {
      setBusy(false);
      setPassword("");
    }
  };

  const initial = (user.fullName || user.email).trim().charAt(0).toUpperCase();

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-brand-950/80 p-4 backdrop-blur-md">
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#fbf8f1] p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-lg font-bold text-white">
            {initial}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink-900">{user.fullName || user.email}</p>
            <p className="truncate text-xs capitalize text-ink-400">{user.role} · locked after {minutes} min</p>
          </div>
        </div>

        <h1 className="mt-5 font-display text-lg font-bold text-ink-900">Till locked</h1>
        <p className="mt-1 text-sm text-ink-500">Enter your password to keep working.</p>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <div>
            <label htmlFor="lock-password" className="label">Password</label>
            <input
              id="lock-password"
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
              disabled={busy}
            />
            {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
          </div>
          <button type="submit" className="btn-primary w-full" disabled={busy || !password}>
            {busy ? <Spinner size={16} /> : null}
            {busy ? "Checking…" : "Unlock"}
          </button>
        </form>

        <button
          type="button"
          className="mt-3 w-full text-center text-xs font-medium text-ink-400 hover:text-ink-700"
          onClick={onSignOut}
        >
          Sign out instead
        </button>
      </div>
    </div>
  );
}

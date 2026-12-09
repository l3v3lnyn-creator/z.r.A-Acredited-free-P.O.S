import { useCallback, useEffect, useState } from "react";
import { daysSinceBackup } from "../lib/repo/backup";
import { saveBackupFile } from "../lib/repo/backupActions";
import type { Toasts } from "../hooks/useToasts";
import { Spinner } from "./Spinner";

const DISMISS_KEY = "backup_reminder_dismissed_on";
const STALE_DAYS = 7;

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * A quiet strip that appears when this till has gone a week without a backup
 * (or has never been backed up). Backups are the only real safety net for a
 * shop whose data lives on one PC.
 */
export function BackupReminder({ toasts }: { toasts: Toasts }) {
  const [days, setDays] = useState<number | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const check = useCallback(async () => {
    try {
      setDays(await daysSinceBackup());
    } catch {
      setDays(null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const value = await daysSinceBackup();
        if (alive) setDays(value);
      } catch {
        if (alive) setDays(null);
      }
    })();
    const interval = window.setInterval(() => { void check(); }, 60 * 60_000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, [check]);

  const stale = days === null || (typeof days === "number" && days >= STALE_DAYS);
  const hiddenToday = (() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === todayKey();
    } catch {
      return false;
    }
  })();

  if (days === undefined || !stale || dismissed || hiddenToday) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, todayKey());
    } catch {
      /* ignore */
    }
    setDismissed(true);
  };

  const backupNow = async () => {
    setBusy(true);
    try {
      const result = await saveBackupFile();
      if (result.ok) {
        toasts.success(result.path ? `Backup saved to ${result.path}` : "Backup saved");
        setDays(0);
      } else if (!result.canceled) {
        toasts.error(result.message ?? "Could not save the backup");
      }
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not save the backup");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-amber-300/60 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
        <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
      <span className="min-w-0 flex-1">
        {days === null
          ? "This till has never been backed up. A disk failure would lose every sale."
          : `Last backup was ${days} days ago. Back up now to protect today's sales.`}
      </span>
      <button className="btn-primary px-2.5 py-1 text-[11px]" onClick={backupNow} disabled={busy}>
        {busy ? <Spinner size={12} /> : null}
        {busy ? "Saving…" : "Back up now"}
      </button>
      <button className="rounded-md px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100" onClick={dismiss}>
        Later
      </button>
    </div>
  );
}

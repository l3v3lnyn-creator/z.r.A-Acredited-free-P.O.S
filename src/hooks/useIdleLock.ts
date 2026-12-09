import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "idle_lock_minutes";
const DEFAULT_MINUTES = 15;

/** Minutes of inactivity before the till locks. 0 disables the lock. */
export function idleLockMinutes(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_MINUTES;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return DEFAULT_MINUTES;
    return Math.min(240, Math.round(value));
  } catch {
    return DEFAULT_MINUTES;
  }
}

/**
 * Locks the UI after a period with no pointer or keyboard activity. The timer
 * is suspended while locked, and any activity before the threshold restarts it.
 * Locking (rather than signing out) keeps an in-progress cart on screen.
 */
export function useIdleLock(enabled = true) {
  const minutes = idleLockMinutes();
  const [locked, setLocked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const arm = useCallback(() => {
    clear();
    if (!enabled || locked || minutes <= 0) return;
    timer.current = setTimeout(() => setLocked(true), minutes * 60_000);
  }, [clear, enabled, locked, minutes]);

  useEffect(() => {
    if (!enabled || locked || minutes <= 0) {
      clear();
      return;
    }

    arm();
    const events: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "wheel", "touchstart"];
    for (const event of events) window.addEventListener(event, arm, { passive: true });
    return () => {
      clear();
      for (const event of events) window.removeEventListener(event, arm);
    };
  }, [arm, clear, enabled, locked, minutes]);

  const unlock = useCallback(() => {
    setLocked(false);
    // Re-arm after the state update lands.
    window.setTimeout(arm, 0);
  }, [arm]);

  const lockNow = useCallback(() => setLocked(true), []);

  return { locked, unlock, lockNow, minutes };
}

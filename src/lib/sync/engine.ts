import { db } from "../db";
import { ensureDeviceRegistered, getCachedDeviceCode } from "../device";
import { pushOnce, problemCount } from "./push";
import { pullOnce } from "./pull";
import { pruneDone, recoverInflight, wakeFailedOps } from "./queue";
import { fiscalisePendingInvoices } from "./fiscal";

export interface SyncSnapshot {
  storeId: string | null;
  online: boolean;
  syncing: boolean;
  pending: number;
  failed: number;
  conflicts: number;
  lastSyncAt: string | null;
  lastError: string | null;
  deviceCode: string;
}

const listeners = new Set<() => void>();

let snapshot: SyncSnapshot = {
  storeId: null,
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  syncing: false,
  pending: 0,
  failed: 0,
  conflicts: 0,
  lastSyncAt: null,
  lastError: null,
  deviceCode: "T01",
};

let running: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let wired = false;
let queued = false;

function emit(): void {
  for (const fn of listeners) fn();
}

function setState(patch: Partial<SyncSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  emit();
}

export function getSyncSnapshot(): SyncSnapshot {
  return snapshot;
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

const ACTIVE_STATUSES = ["pending", "inflight", "failed", "conflict"] as const;

async function refreshCounts(storeId: string): Promise<void> {
  // Count through the [store_id+status] index: a day of finished ops should
  // never be scanned just to show how many changes are still waiting.
  const [counts, problems] = await Promise.all([
    Promise.all(
      ACTIVE_STATUSES.map((status) => db.outbox.where("[store_id+status]").equals([storeId, status]).count()),
    ),
    problemCount(storeId),
  ]);
  const pending = counts.reduce((total, n) => total + n, 0);
  setState({ pending, failed: problems.failed, conflicts: problems.conflicts });
}

export async function syncNow(reason = "manual"): Promise<void> {
  if (running) {
    // A write landed while a pass was in flight. Run once more as soon as this
    // pass settles so it is not left waiting for the 30s timer.
    queued = true;
    return running;
  }

  const storeId = snapshot.storeId;
  if (!storeId) return;

  if (!isOnline()) {
    setState({ online: false });
    await refreshCounts(storeId);
    return;
  }

  running = (async () => {
    setState({ syncing: true, lastError: null, online: true });
    try {
      await recoverInflight(storeId);
      // Give previously-failed ops a fresh attempt (e.g. after the network or
      // the server schema was unavailable when they were first queued).
      await wakeFailedOps(storeId);
      const deviceId = await ensureDeviceRegistered(storeId);
      setState({ deviceCode: deviceId });

      for (let i = 0; i < 12; i += 1) {
        const result = await pushOnce(storeId, deviceId);
        if (result.offline) {
          setState({ online: false, lastError: result.error ?? null });
          break;
        }
        if (result.pushed === 0 && result.failed === 0) break;
      }

      if (isOnline()) {
        const pulled = await pullOnce(storeId);
        if (pulled.offline) {
          setState({ online: false, lastError: pulled.error ?? null });
        } else if (pulled.error) {
          // Reached the server but it refused the pull: stay online, keep the
          // previous "last sync" time and surface the error for the next tick.
          setState({ online: true, lastError: pulled.error });
        } else {
          try {
            await fiscalisePendingInvoices(storeId);
          } catch {
            /* ZRA retries on a later cycle */
          }

          await pruneDone(storeId);
          setState({ online: true, lastSyncAt: new Date().toISOString() });
          window.dispatchEvent(new CustomEvent("pos:data-changed", { detail: { storeId, reason } }));
        }
      }

      await refreshCounts(storeId);
    } catch (err) {
      setState({ lastError: err instanceof Error ? err.message : "Sync failed" });
      await refreshCounts(storeId);
    } finally {
      setState({ syncing: false });
      running = null;
      if (queued) {
        queued = false;
        void syncNow("follow-up");
      }
    }
  })();

  return running;
}

export async function flushOutbox(storeId: string): Promise<void> {
  if (!isOnline()) return;
  const deviceId = await ensureDeviceRegistered(storeId);
  for (let i = 0; i < 8; i += 1) {
    const result = await pushOnce(storeId, deviceId);
    if (result.offline || (result.pushed === 0 && result.failed === 0)) break;
  }
  await refreshCounts(storeId);
}

/**
 * Lightweight pull used by the 30s timer when there is nothing to push. It
 * still advances `lastSyncAt` and tells the views to reload, so a device that
 * is online keeps receiving other devices' changes without a full push pass.
 */
async function pollOnce(storeId: string): Promise<void> {
  const pulled = await pullOnce(storeId);
  if (pulled.offline) {
    setState({ online: false, lastError: pulled.error ?? null });
    return;
  }
  if (pulled.error) {
    setState({ online: true, lastError: pulled.error });
    return;
  }
  setState({ online: true, lastError: null, lastSyncAt: new Date().toISOString() });
  window.dispatchEvent(new CustomEvent("pos:data-changed", { detail: { storeId, reason: "poll" } }));
}

function tick(): void {
  const storeId = snapshot.storeId;
  if (!storeId) return;
  if (!isOnline()) {
    setState({ online: false });
    return;
  }
  if (snapshot.pending > 0 || snapshot.failed > 0) {
    void syncNow("timer");
    return;
  }
  void pollOnce(storeId).catch(() => undefined);
}

function ensureTimer(): void {
  if (timer) return;
  timer = setInterval(tick, 30_000);
}

export async function initSync(storeId: string): Promise<void> {
  if (snapshot.storeId !== storeId) {
    setState({
      storeId,
      deviceCode: await getCachedDeviceCode(storeId),
      lastSyncAt: null,
      lastError: null,
    });
  }

  if (!wired) {
    wired = true;

    window.addEventListener("online", () => {
      setState({ online: true });
      void syncNow("online");
    });

    window.addEventListener("offline", () => {
      setState({ online: false });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void syncNow("focus");
    });
  }

  // Keep the timer outside the one-time wiring so a re-login (stopSync then
  // initSync) starts polling again without duplicating the listeners.
  ensureTimer();

  await refreshCounts(storeId);
  await syncNow("start");
}

export function stopSync(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  setState({ storeId: null });
}

export async function noteLocalWrite(storeId: string): Promise<void> {
  await refreshCounts(storeId);
  void syncNow("write");
}

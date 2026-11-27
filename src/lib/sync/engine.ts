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

async function refreshCounts(storeId: string): Promise<void> {
  const [pending, problems] = await Promise.all([
    db.outbox.where({ store_id: storeId }).filter((o) => o.status !== "done").count(),
    problemCount(storeId),
  ]);
  setState({ pending, failed: problems.failed, conflicts: problems.conflicts });
}

export async function syncNow(reason = "manual"): Promise<void> {
  if (running) return running;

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
        } else {
          setState({ online: true });
        }

        try {
          await fiscalisePendingInvoices(storeId);
        } catch {
          /* ZRA retries on a later cycle */
        }

        await pruneDone(storeId);
        setState({ lastSyncAt: new Date().toISOString() });
        window.dispatchEvent(new CustomEvent("pos:data-changed", { detail: { storeId, reason } }));
      }

      await refreshCounts(storeId);
    } catch (err) {
      setState({ lastError: err instanceof Error ? err.message : "Sync failed" });
      await refreshCounts(storeId);
    } finally {
      setState({ syncing: false });
      running = null;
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

    timer = setInterval(() => {
      if (!snapshot.storeId) return;
      if (!isOnline()) {
        setState({ online: false });
        return;
      }
      if (snapshot.pending > 0 || snapshot.failed > 0) {
        void syncNow("timer");
      } else {
        void pullOnce(snapshot.storeId)
          .then(() => {
            window.dispatchEvent(new CustomEvent("pos:data-changed", { detail: { storeId: snapshot.storeId, reason: "poll" } }));
          })
          .catch(() => undefined);
      }
    }, 30_000);
  }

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

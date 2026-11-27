import { useEffect, useState } from "react";
import { db } from "../lib/db";
import { getSyncSnapshot, syncNow } from "../lib/sync/engine";
import { useSync } from "../hooks/useSync";
import { formatDate } from "../lib/money";
import type { ConflictRow, OutboxOp } from "../lib/db";

function ago(iso: string | null): string {
  if (!iso) return "never";
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  return `${Math.floor(diff / 86_400_000)} d ago`;
}

export function SyncStatus() {
  const sync = useSync();
  const [open, setOpen] = useState(false);
  const [ops, setOps] = useState<OutboxOp[]>([]);
  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);

  useEffect(() => {
    if (!open || !sync.storeId) return;
    void (async () => {
      const [pending, bad] = await Promise.all([
        db.outbox.where({ store_id: sync.storeId! }).filter((o) => o.status !== "done").toArray(),
        db.conflicts.where({ store_id: sync.storeId! }).filter((c) => c.resolved_at === null).toArray(),
      ]);
      setOps(pending.sort((a, b) => a.created_at - b.created_at));
      setConflicts(bad);
    })();
  }, [open, sync.storeId, sync.pending, sync.failed, sync.conflicts]);

  const label = sync.syncing
    ? "Syncing"
    : !sync.online
      ? "Offline"
      : sync.failed > 0 || sync.conflicts > 0
        ? "Needs attention"
        : sync.pending > 0
          ? `${sync.pending} pending`
          : "Online";

  const tone = sync.syncing
    ? "bg-sky-400"
    : !sync.online
      ? "bg-amber-400"
      : sync.failed > 0 || sync.conflicts > 0
        ? "bg-rose-400"
        : sync.pending > 0
          ? "bg-amber-300"
          : "bg-emerald-400";

  const retryFailed = async () => {
    if (!sync.storeId) return;
    const failed = await db.outbox.where({ store_id: sync.storeId, status: "failed" }).toArray();
    await db.transaction("rw", db.outbox, async () => {
      for (const op of failed) {
        await db.outbox.update(op.op_id, { status: "pending", next_attempt_at: 0 });
      }
    });
    await syncNow("retry");
  };

  return (
    <div className="relative flex-shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Sync status"
        className="flex h-8 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-2.5 text-[11px] font-medium leading-none text-white/85 backdrop-blur-sm transition hover:border-white/25 hover:bg-white/15 hover:text-white"
      >
        <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${tone} ${sync.syncing ? "animate-pulse" : ""}`} />
        <span className="hidden max-w-[110px] truncate sm:inline">{label}</span>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-40 mt-2.5 w-80 overflow-hidden rounded-2xl border border-ink-200/70 bg-[#fffdf9] shadow-card-xl animate-pop">
            <div className="border-b border-ink-100 bg-[#f7f4ed] px-4 py-3">
              <p className="font-display text-sm font-bold text-ink-900">Sync</p>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {sync.online ? "Connected" : "Working offline"} · last sync {ago(sync.lastSyncAt)}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 px-4 py-3 text-center">
              <div>
                <p className="text-lg font-bold text-ink-900">{sync.pending}</p>
                <p className="text-[10px] uppercase tracking-wide text-ink-400">Pending</p>
              </div>
              <div>
                <p className="text-lg font-bold text-rose-600">{sync.failed}</p>
                <p className="text-[10px] uppercase tracking-wide text-ink-400">Failed</p>
              </div>
              <div>
                <p className="text-lg font-bold text-amber-600">{sync.conflicts}</p>
                <p className="text-[10px] uppercase tracking-wide text-ink-400">Conflicts</p>
              </div>
            </div>

            <div className="space-y-1 px-4 pb-2 text-[11px] text-ink-500">
              <p>Device <span className="font-mono font-semibold text-ink-700">{sync.deviceCode}</span></p>
              <p>Local receipts use <span className="font-mono">{sync.deviceCode}-000001</span></p>
              {sync.lastError && <p className="text-rose-600">{sync.lastError}</p>}
            </div>

            {ops.length > 0 && (
              <div className="max-h-40 overflow-y-auto border-t border-ink-100 px-4 py-2">
                {ops.slice(0, 8).map((op) => (
                  <div key={op.op_id} className="flex items-center justify-between gap-2 py-1 text-[11px]">
                    <span className="truncate text-ink-600">
                      {op.entity} · {op.op}
                    </span>
                    <span className={op.status === "failed" ? "text-rose-600" : op.status === "conflict" ? "text-amber-600" : "text-ink-400"}>
                      {op.status}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {conflicts.length > 0 && (
              <div className="border-t border-ink-100 px-4 py-2 text-[11px] text-amber-700">
                {conflicts.length} change{conflicts.length === 1 ? "" : "s"} could not be merged. Review in Settings → Sync.
              </div>
            )}

            <div className="flex gap-2 border-t border-ink-100 p-3">
              <button
                onClick={() => void syncNow("drawer")}
                disabled={sync.syncing}
                className="btn-primary flex-1 py-2 text-xs disabled:opacity-60"
              >
                {sync.syncing ? "Syncing…" : "Sync now"}
              </button>
              {sync.failed > 0 && (
                <button onClick={() => void retryFailed()} className="btn-ghost px-3 py-2 text-xs text-ink-600">
                  Retry
                </button>
              )}
            </div>

            <div className="border-t border-ink-100 px-4 py-2 text-[10px] text-ink-400">
              {sync.storeId ? `Store ${sync.storeId.slice(0, 8)}` : "No store"}
              {sync.lastSyncAt ? ` · ${formatDate(sync.lastSyncAt)}` : ""}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function OfflineBanner() {
  const sync = useSync();

  if (sync.online && sync.pending === 0) return null;

  return (
    <div
      className={`flex flex-shrink-0 items-center justify-center gap-2 border-b px-3 py-1.5 text-[11px] ${
        sync.online
          ? "border-amber-200 bg-amber-50 text-amber-800"
          : "border-amber-300 bg-amber-100 text-amber-900"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${sync.online ? "bg-amber-400" : "bg-amber-600"}`} />
      {sync.online
        ? `${sync.pending} change${sync.pending === 1 ? "" : "s"} waiting to sync`
        : `Offline — sales are saved on this device and will sync automatically (${sync.pending} pending)`}
    </div>
  );
}

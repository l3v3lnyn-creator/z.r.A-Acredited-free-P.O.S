import { useCallback, useEffect, useMemo, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { listAuditEvents } from "../lib/audit";
import type { AuditAction, LocalAuditEvent } from "../lib/db";
import { toCSV, downloadCSV } from "../lib/csv";
import { EmptyState } from "./EmptyState";
import { Spinner } from "./Spinner";
import type { Toasts } from "../hooks/useToasts";

const ACTION_LABELS: Record<AuditAction, string> = {
  "sale.void": "Sale voided",
  "sale.refund": "Refund",
  "sale.payment": "Credit payment",
  "sale.discount": "Discount",
  "stock.adjust": "Stock adjustment",
  "stock.take": "Stock take",
  "shift.close": "Shift closed",
  "purchase.create": "Purchase order",
  "purchase.receive": "Goods received",
  "supplier.create": "Supplier added",
  "supplier.update": "Supplier edited",
  "supplier.delete": "Supplier archived",
  "user.create": "User added",
  "user.update": "User edited",
  "user.password_reset": "Password reset",
  "user.permissions": "Permissions changed",
  "backup.export": "Backup saved",
  "backup.restore": "Backup restored",
};

const ACTION_TONE: Record<string, string> = {
  "sale.void": "bg-rose-100 text-rose-700",
  "sale.refund": "bg-rose-100 text-rose-700",
  "sale.discount": "bg-amber-100 text-amber-700",
  "shift.close": "bg-blue-100 text-blue-700",
  "purchase.receive": "bg-emerald-100 text-emerald-700",
  "user.password_reset": "bg-amber-100 text-amber-700",
  "backup.restore": "bg-amber-100 text-amber-700",
};

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Read-only activity log. Rows are written by the repositories, not this screen,
 * so a failed render here can never lose an audit record.
 */
export function AuditLogPanel({ toasts }: { toasts: Toasts }) {
  const [rows, setRows] = useState<LocalAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [action, setAction] = useState<AuditAction | "all">("all");

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setRows(await listAuditEvents(storeId, { limit: 500 }));
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (action !== "all" && row.action !== action) return false;
      if (!needle) return true;
      return [row.actor_name, row.summary, row.action, row.entity]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [rows, query, action]);

  const exportCsv = () => {
    const data = filtered.map((row) => ({
      when: when(row.created_at),
      user: row.actor_name ?? "Unknown",
      role: row.actor_role ?? "",
      action: ACTION_LABELS[row.action] ?? row.action,
      summary: row.summary,
      entity: row.entity,
      entity_id: row.entity_id ?? "",
    }));
    downloadCSV(`activity-log-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(data));
    toasts.success("Activity log exported");
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input max-w-xs"
          placeholder="Search user, action or details…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="input w-auto" value={action} onChange={(e) => setAction(e.target.value as AuditAction | "all")}>
          <option value="all">All actions</option>
          {(Object.keys(ACTION_LABELS) as AuditAction[]).map((key) => (
            <option key={key} value={key}>{ACTION_LABELS[key]}</option>
          ))}
        </select>
        <span className="text-xs text-ink-400">{filtered.length} event(s)</span>
        <div className="ml-auto flex gap-2">
          <button className="btn-outline" onClick={() => void load()}>Refresh</button>
          <button className="btn-outline" onClick={exportCsv} disabled={filtered.length === 0}>Export CSV</button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-12 text-ink-400"><Spinner size={24} /></div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No activity recorded"
          description="Refunds, voids, discounts, stock changes, shift closes and user changes appear here."
        />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-ink-200 bg-white md:block">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-4 py-2 font-medium">User</th>
                  <th className="px-4 py-2 font-medium">Action</th>
                  <th className="px-4 py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-ink-50/60">
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-ink-500">{when(row.created_at)}</td>
                    <td className="px-4 py-2.5">
                      <p className="text-xs font-medium text-ink-900">{row.actor_name ?? "Unknown"}</p>
                      <p className="text-[10px] capitalize text-ink-400">{row.actor_role ?? "—"}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`chip ${ACTION_TONE[row.action] ?? "bg-ink-100 text-ink-600"}`}>
                        {ACTION_LABELS[row.action] ?? row.action}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-ink-600">
                      {row.summary}
                      {row.entity_id && (
                        <span className="ml-1 font-mono text-[10px] text-ink-300">{row.entity_id.slice(0, 8)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-200 bg-white md:hidden">
            {filtered.map((row) => (
              <div key={row.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className={`chip ${ACTION_TONE[row.action] ?? "bg-ink-100 text-ink-600"}`}>
                    {ACTION_LABELS[row.action] ?? row.action}
                  </span>
                  <span className="text-[10px] text-ink-400">{when(row.created_at)}</span>
                </div>
                <p className="mt-1 text-sm text-ink-700">{row.summary}</p>
                <p className="text-[11px] text-ink-400">{row.actor_name ?? "Unknown"} · {row.actor_role ?? "—"}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import type { ZraInvoice } from "../lib/types";
import { formatMoney, formatDate } from "../lib/money";
import { toCSV, downloadCSV } from "../lib/csv";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { EmptyState } from "../components/EmptyState";
import { getActiveStoreId } from "../lib/activeStore";
import { deleteInvoice, markInvoicePaid } from "../lib/repo/invoices";
import type { Toasts } from "../hooks/useToasts";

interface ReceiptsReportProps {
  sales: ZraInvoice[];
  toasts: Toasts;
  locationId?: string;
}

export function ReceiptsReport({ sales, toasts, locationId }: ReceiptsReportProps) {
  const { locationId: locFilter } = useActiveLocation();

  // Status filter state
  const [status, setStatus] = useState<"all" | "paid" | "credit" | "local" | "failed">("all");

  // Filter the sales array
  const filtered = useMemo(() => {
    let result = sales.filter(
      (s) => (!locationId || s.location_id === locationId) && s.sale_status !== "failed"
    );
    if (status !== "all") {
      if (status === "paid") result = result.filter((s) => s.payment_status === "paid" || (s.balance_due ?? 0) === 0);
      if (status === "credit") result = result.filter((s) => s.payment_status === "credit" || (s.balance_due ?? 0) > 0);
      if (status === "local") result = result.filter((s) => s.sale_status === "not_required");
      if (status === "failed") result = result.filter((s) => s.sale_status === "failed");
    }
    return result;
  }, [sales, locationId, status]);

  const summary = useMemo(() => {
    const total = sales.reduce((s, x) => s + (x.tot_amt ?? 0), 0);
    const paid = sales.filter((s) => s.payment_status === "paid" || (s.balance_due ?? 0) === 0).length;
    const credit = sales.filter((s) => s.payment_status === "credit" || (s.balance_due ?? 0) > 0).length;
    const local = sales.filter((s) => s.sale_status === "not_required").length;
    return { total, paid, credit, local };
  }, [sales]);

  const deleteSale = async (sale: ZraInvoice) => {
    if (!window.confirm("Are you sure? This will permanently delete the sale record.")) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await deleteInvoice(storeId, sale.id);
      toasts.success("Sale deleted from history");
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to delete sale");
    }
  };

  const markAsPaid = async (sale: ZraInvoice) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    try {
      await markInvoicePaid(storeId, {
        id: sale.id,
        localid: sale.localid,
        balance_due: Number(sale.balance_due ?? sale.tot_amt ?? 0),
        tot_amt: Number(sale.tot_amt ?? 0),
      });
      toasts.success("Sale marked as paid");
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to mark as paid");
    }
  };

  const exportCsv = () => {
    const rows = filtered.map((s) => ({
      date: formatDate(s.created_at),
      receipt_id: s.localid?.slice(0, 8) ?? s.rcpt_no ?? "—",
      customer: s.customer_id ? "Customer" : "—",
      total: formatMoney(s.tot_amt ?? 0),
      status: s.payment_status === "paid" ? "Paid" : s.payment_status === "credit" ? "Credit" : (s.sale_status ?? "—"),
    }));
    const csv = toCSV(rows);
    downloadCSV("receipts-history.csv", csv);
  };

  let selected: ZraInvoice | null = null;

  return (
    <div className="p-4 sm:p-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6">
          <p className="eyebrow">Receipt History</p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-[-0.03em] text-ink-900">
            Receipt History
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            View, search, edit, and delete all sales receipts from this store.
          </p>
        </div>

        {/* Status filter pills */}
        <div className="mb-4 flex gap-1">
          {(["all", "paid", "credit", "local", "failed"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatus(s === "all" ? "all" : s)}
              className={`rounded-md px-2.5 py-1.5 text-[10px] font-semibold capitalize transition ${status === s ? "bg-brand-600 text-white" : "text-ink-500 hover:bg-ink-100"}`}
            >
              {s === "all" ? "All" : s === "paid" ? "Paid" : s === "credit" ? "Credit" : s === "local" ? "Local" : "Failed"}
            </button>
          ))}
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 mb-4">
          <div>
            <p className="text-xs text-ink-500">Total receipts</p>
            <p className="text-2xl font-bold text-ink-900">{filtered.length}</p>
          </div>
          <div>
            <p className="text-xs text-ink-500">Paid</p>
            <p className="text-2xl font-bold text-emerald-600">{summary.paid}</p>
          </div>
          <div>
            <p className="text-xs text-ink-500">Credit / Outstanding</p>
            <p className="text-2xl font-bold text-rose-600">{summary.credit}</p>
          </div>
          <div>
            <p className="text-xs text-ink-500">Local receipts</p>
            <p className="text-2xl font-bold text-ink-400">{summary.local}</p>
          </div>
        </div>

        {/* Export CSV button */}
        <div className="mb-4">
          <button onClick={exportCsv} className="btn-primary flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M10 3h10l-2 8h-5l-2-8H5l2 8 4.5-5.5L15 6l-4.5 5.5z" />
            </svg>
            Export CSV
          </button>
        </div>

        {/* Table of receipts */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-ink-200/70 bg-ink-50/50 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Receipt #</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-ink-50">
                  <td className="px-4 py-3 text-ink-600 text-[11px]">{formatDate(s.created_at)}</td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-500">
                    {s.localid?.slice(0, 8) ?? s.rcpt_no ?? "—"}
                  </td>
                  <td className="px-4 py-3">
                    {s.customer_id && (s as any).customer_name
                      ? (s as any).customer_name
                      : s.customer_id
                      ? "Customer"
                      : "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-ink-900">
                    {formatMoney(s.tot_amt ?? 0)}
                  </td>
                  <td className="px-4 py-3">
                    {s.payment_status === "paid" && <span className="text-emerald-600">Paid</span>}
                    {s.payment_status === "credit" && <span className="text-rose-600">Credit</span>}
                    {s.sale_status === "not_required" && <span className="text-ink-400">Local</span>}
                    {s.sale_status === "pending" && <span className="text-amber-600">Pending</span>}
                    {s.sale_status === "failed" && <span className="text-rose-600">Failed</span>}
                    {s.sale_status ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => setStatus((prev) => (prev === "all" ? "paid" : "all"))}
                        className="rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                        title="Show paid only"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M18 6L6 18M6 6l12 12" />
                        </svg>
                      </button>
                      <button
                        onClick={() => setStatus((prev) => (prev === "all" ? "credit" : "all"))}
                        className="rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                        title="Show credit"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" />
                        </svg>
                      </button>
                      <button
                        onClick={() => setStatus((prev) => (prev === "all" ? "local" : "all"))}
                        className="rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                        title="Show local"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                        </svg>
                      </button>
                      <button
                        onClick={() => setStatus((prev) => (prev === "all" ? "failed" : "all"))}
                        className="rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                        title="Show failed"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1l4 8l12-4l12 8l4-8M15 3H9m12 3L15 12m3 0l3-3m-3 3l-3-3" />
                        </svg>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Delete / Mark Paid modals */}
        {status === "paid" && selected && (
          <div className="fixed inset-0 z-50 bg-black/40 rounded-md p-4 flex items-center justify-center">
            <div className="bg-white rounded-xl p-6 max-w-sm w-full shadow-xl">
              <p className="mb-4 text-lg font-semibold">Mark as paid?</p>
              <p className="text-sm text-ink-500 mb-6">
                Mark this receipt as paid and clear the balance due?
              </p>
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => setStatus((prev) => prev === "paid" ? "all" : prev)}
                  className="btn-ghost px-4 py-1.5 rounded text-ink-500"
                >
                  Cancel
                </button>
                <button
                  onClick={() => { markAsPaid(selected); setStatus("all"); }}
                  className="btn-primary px-4 py-1.5 rounded"
                >
                  Mark as paid
                </button>
              </div>
            </div>
          </div>
        )}

        {status === "failed" && selected && (
          <div className="fixed inset-0 z-50 bg-black/40 rounded-md p-4 flex items-center justify-center">
            <div className="bg-white rounded-xl p-6 max-w-sm w-full shadow-xl">
              <p className="mb-4 text-lg font-semibold">Delete sale?</p>
              <p className="text-sm text-ink-500 mb-6">
                This will permanently delete the sale record and its lines. Continue?
              </p>
              <div className="flex justify-end gap-3">
                <button
                  onClick={() => setStatus((prev) => prev === "failed" ? "all" : prev)}
                  className="btn-ghost px-4 py-1.5 rounded text-ink-500"
                >
                  Cancel
                </button>
                <button
                  onClick={() => { deleteSale(selected); setStatus("all"); }}
                  className="btn-primary px-4 py-1.5 rounded"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
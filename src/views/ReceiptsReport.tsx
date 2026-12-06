import { useEffect, useMemo, useState } from "react";
import type { ZraInvoice } from "../lib/types";
import { formatMoney, formatDate } from "../lib/money";
import { toCSV, downloadCSV } from "../lib/csv";
import { downloadXlsx } from "../lib/spreadsheet";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { useTableSort } from "../hooks/useTableSort";
import { EmptyState } from "../components/EmptyState";
import { SortableTh } from "../components/SortableTh";
import { getActiveStoreId } from "../lib/activeStore";
import { deleteInvoice, markInvoicePaid } from "../lib/repo/invoices";
import type { Toasts } from "../hooks/useToasts";

interface ReceiptsReportProps {
  sales: ZraInvoice[];
  toasts: Toasts;
  locationId?: string;
}

function receiptSortValue(sale: ZraInvoice, key: string): string | number {
  switch (key) {
    case "receipt": return sale.local_receipt_no ?? sale.localid ?? (sale.rcpt_no != null ? String(sale.rcpt_no) : "");
    case "cashier": return sale.user_name ?? "";
    case "customer": return sale.customer_name ?? "";
    case "total": return Number(sale.tot_amt ?? 0);
    case "status": return sale.payment_status ?? sale.sale_status ?? "";
    default: return new Date(sale.created_at).getTime();
  }
}

export function ReceiptsReport({ sales, toasts, locationId }: ReceiptsReportProps) {
  const { locationId: locFilter } = useActiveLocation();

  // Status filter state
  const [status, setStatus] = useState<"all" | "paid" | "credit" | "local" | "failed">("all");
  const [search, setSearch] = useState("");
  const [cashier, setCashier] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const cashiers = useMemo(
    () => Array.from(new Set(sales.map((s) => s.user_name || "unknown"))).sort(),
    [sales],
  );

  // Filter the sales array
  const filtered = useMemo(() => {
    let result = sales.filter((s) => !locationId || s.location_id === locationId);
    if (status !== "all") {
      if (status === "paid") result = result.filter((s) => s.payment_status === "paid" || (s.balance_due ?? 0) === 0);
      if (status === "credit") result = result.filter((s) => s.payment_status === "credit" || (s.balance_due ?? 0) > 0);
      if (status === "local") result = result.filter((s) => s.sale_status === "not_required");
      if (status === "failed") result = result.filter((s) => s.sale_status === "failed");
    }

    const q = search.trim().toLowerCase();
    if (q) {
      result = result.filter((s) =>
        (s.local_receipt_no ?? "").toLowerCase().includes(q) ||
        (s.localid ?? "").toLowerCase().includes(q) ||
        (s.rcpt_no != null && String(s.rcpt_no).includes(q)) ||
        (s.user_name ?? "").toLowerCase().includes(q) ||
        (s.customer_name ?? "").toLowerCase().includes(q),
      );
    }

    if (cashier !== "all") {
      result = result.filter((s) => (s.user_name || "unknown") === cashier);
    }

    if (from) result = result.filter((s) => s.created_at.slice(0, 10) >= from);
    if (to) result = result.filter((s) => s.created_at.slice(0, 10) <= to);

    return result;
  }, [sales, locationId, status, search, cashier, from, to]);

  const { sorted, sort, toggle } = useTableSort(filtered, { key: "date", direction: "desc" }, receiptSortValue);

  const summary = useMemo(() => {
    const total = filtered.reduce((s, x) => s + (x.tot_amt ?? 0), 0);
    const paid = filtered.filter((s) => s.payment_status === "paid" || (s.balance_due ?? 0) === 0).length;
    const credit = filtered.filter((s) => s.payment_status === "credit" || (s.balance_due ?? 0) > 0).length;
    const local = filtered.filter((s) => s.sale_status === "not_required").length;
    return { total, paid, credit, local };
  }, [filtered]);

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

  const reportRows = sorted.map((s) => ({
    date: formatDate(s.created_at),
    receipt_no: s.local_receipt_no ?? s.localid?.slice(0, 12) ?? (s.rcpt_no != null ? String(s.rcpt_no) : "—"),
    cashier: s.user_name || "—",
    customer: s.customer_name ?? (s.customer_id ? "Customer" : "—"),
    total: formatMoney(s.tot_amt ?? 0),
    status: s.payment_status === "paid" ? "Paid" : s.payment_status === "credit" ? "Credit" : (s.sale_status ?? "—"),
  }));

  const exportCsv = () => {
    downloadCSV("receipts-history.csv", toCSV(reportRows));
  };
  const exportExcel = async () => {
    await downloadXlsx("receipts-history.xlsx", "Receipts", reportRows);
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

        {/* Search and filters */}
        <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="receipt-search">Search</label>
            <input
              id="receipt-search"
              aria-label="Search receipts"
              className="input"
              placeholder="Receipt number, cashier or customer…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="receipt-cashier">Cashier</label>
            <select
              id="receipt-cashier"
              aria-label="Filter by cashier"
              className="input"
              value={cashier}
              onChange={(e) => setCashier(e.target.value)}
            >
              <option value="all">All cashiers</option>
              {cashiers.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <label className="label" htmlFor="receipt-from">From</label>
              <input
                id="receipt-from"
                aria-label="Receipts from date"
                type="date"
                className="input"
                value={from}
                max={to || undefined}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="min-w-0 flex-1">
              <label className="label" htmlFor="receipt-to">To</label>
              <input
                id="receipt-to"
                aria-label="Receipts to date"
                type="date"
                className="input"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          </div>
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
            <p className="text-2xl font-bold tabular-nums text-ink-900">{filtered.length}</p>
          </div>
          <div>
            <p className="text-xs text-ink-500">Paid</p>
            <p className="text-2xl font-bold tabular-nums text-emerald-600">{summary.paid}</p>
          </div>
          <div>
            <p className="text-xs text-ink-500">Credit / Outstanding</p>
            <p className="text-2xl font-bold tabular-nums text-rose-600">{summary.credit}</p>
          </div>
          <div>
            <p className="text-xs text-ink-500">Local receipts</p>
            <p className="text-2xl font-bold tabular-nums text-ink-400">{summary.local}</p>
          </div>
        </div>

        {/* Export buttons */}
        <div className="mb-4 flex flex-wrap gap-2">
          <button onClick={exportCsv} className="btn-primary flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M10 3h10l-2 8h-5l-2-8H5l2 8 4.5-5.5L15 6l-4.5 5.5z" />
            </svg>
            Export CSV
          </button>
          <button onClick={exportExcel} className="btn-outline flex items-center gap-2">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M10 3h10l-2 8h-5l-2-8H5l2 8 4.5-5.5L15 6l-4.5 5.5z" />
            </svg>
            Export Excel
          </button>
        </div>

        {/* Table of receipts */}
        {filtered.length === 0 ? (
          <EmptyState title="No receipts match" description="Try a different receipt number, cashier or date." />
        ) : (
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-ink-200/70">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 border-b border-ink-200/70 bg-[#f8f6f1] text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
              <tr>
                <SortableTh label="Date" sortKey="date" sort={sort} onSort={toggle} />
                <SortableTh label="Receipt #" sortKey="receipt" sort={sort} onSort={toggle} />
                <SortableTh label="Cashier" sortKey="cashier" sort={sort} onSort={toggle} />
                <SortableTh label="Customer" sortKey="customer" sort={sort} onSort={toggle} />
                <SortableTh label="Total" sortKey="total" sort={sort} onSort={toggle} align="right" />
                <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggle} align="right" />
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {sorted.map((s) => (
                <tr key={s.id} className="hover:bg-ink-50">
                  <td className="px-4 py-3 text-ink-600 text-[11px]">{formatDate(s.created_at)}</td>
                  <td className="px-4 py-3 font-mono text-xs text-ink-500">
                    {s.local_receipt_no ?? s.localid?.slice(0, 12) ?? (s.rcpt_no != null ? String(s.rcpt_no) : "—")}
                  </td>
                  <td className="px-4 py-3 text-xs text-ink-600">{s.user_name || "—"}</td>
                  <td className="px-4 py-3">
                    {s.customer_name ?? (s.customer_id ? "Customer" : "—")}
                  </td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums text-ink-900">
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
        )}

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
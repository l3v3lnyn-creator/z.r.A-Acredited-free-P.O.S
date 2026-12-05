import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { ZraInvoice, ZraCustomer, ZraStockMovement } from "../lib/types";
import { formatMoney, formatDate } from "../lib/money";
import { retryInvoice, retryAllFailed, registerCustomer, processRefund, reportStockMovement } from "../lib/zra";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { ListPageSkeleton } from "../components/Skeleton";
import { Modal } from "../components/Modal";
import { getActiveStoreId } from "../lib/activeStore";
import { localInvoices } from "../lib/repo/reports";
import type { Toasts } from "../hooks/useToasts";

export function ComplianceView({ toasts }: { toasts: Toasts }) {
  const [invoices, setInvoices] = useState<ZraInvoice[]>([]);
  const [customers, setCustomers] = useState<ZraCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [fiscalisedSales, setFiscalisedSales] = useState<ZraInvoice[]>([]);
  const [refunds, setRefunds] = useState<ZraInvoice[]>([]);
  const [stockMovements, setStockMovements] = useState<ZraStockMovement[]>([]);
  const [section, setSection] = useState<"invoices" | "refunds" | "customers" | "stock">("invoices");

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setInvoices([]); setCustomers([]); setFiscalisedSales([]); setRefunds([]); setStockMovements([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    // Invoices and refunds are cached locally, so the compliance lists render
    // on a till with no network. Customers and ZRA stock movements are only
    // maintained by the ZRA proxy, so they stay online-only.
    try {
      const local = await localInvoices(storeId);
      setInvoices(local.filter((i) => ["failed", "pending", "payment_pending"].includes(String(i.sale_status ?? ""))));
      setFiscalisedSales(local.filter((i) => i.sale_status === "fiscalised" && !i.refund));
      setRefunds(local.filter((i) => i.kind === "REFUND"));
    } catch {
      /* keep whatever is on screen */
    }
    setLoading(false);

    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    try {
      const [invRes, custRes, fisRes, refRes, smRes] = await Promise.all([
        supabase.from("zra_invoices").select("*").in("sale_status", ["failed", "pending", "payment_pending"]).order("created_at", { ascending: false }).limit(200),
        supabase.from("zra_customers").select("*").order("created_at", { ascending: false }).limit(200),
        supabase.from("zra_invoices").select("*").eq("sale_status", "fiscalised").eq("refund", false).order("created_at", { ascending: false }).limit(100),
        supabase.from("zra_invoices").select("*").eq("kind", "REFUND").order("created_at", { ascending: false }).limit(100),
        supabase.from("zra_stock_movements").select("*").order("created_at", { ascending: false }).limit(200),
      ]);
      if (invRes.data) setInvoices((invRes.data as ZraInvoice[]) ?? []);
      if (custRes.data) setCustomers((custRes.data as ZraCustomer[]) ?? []);
      if (fisRes.data) setFiscalisedSales((fisRes.data as ZraInvoice[]) ?? []);
      if (refRes.data) setRefunds((refRes.data as ZraInvoice[]) ?? []);
      if (smRes.data) setStockMovements((smRes.data as ZraStockMovement[]) ?? []);
    } catch {
      // Offline: keep cached data
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const failedCount = invoices.filter((i) => i.sale_status === "failed").length;
  const pendingCount = invoices.filter((i) => i.sale_status === "pending" || i.sale_status === "payment_pending").length;
  const unsyncedCustomers = customers.filter((c) => c.sync_status === "pending").length;
  const pendingStockMovements = stockMovements.filter((s) => s.status === "pending").length;

  async function handleRetry(id: string) {
    setRetrying(id);
    const result = await retryInvoice(id);
    if (result.ok) toasts.success("Invoice re-submitted to ZRA successfully");
    else toasts.error(`Retry failed: ${result.error ?? "unknown"}`);
    setRetrying(null);
    load();
  }

  async function handleRetryAll() {
    setRetryingAll(true);
    const result = await retryAllFailed();
    const data = result.data as { retried?: number; succeeded?: number } | null;
    if (result.ok) toasts.success(`Retried ${data?.retried ?? 0} invoices, ${data?.succeeded ?? 0} succeeded`);
    else toasts.error(`Bulk retry failed: ${result.error ?? "unknown"}`);
    setRetryingAll(false);
    load();
  }

  if (loading) return <ListPageSkeleton rows={8} cols={6} />;

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar gap-2">
        <div>
          <p className="eyebrow">ZRA · Fiscal</p>
          <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900">ZRA Compliance</h2>
        </div>
        <div className="ml-auto flex gap-1 overflow-x-auto rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
          <button onClick={() => setSection("invoices")} className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${section === "invoices" ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>
            Invoices {failedCount + pendingCount > 0 && <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] text-white">{failedCount + pendingCount}</span>}
          </button>
          <button onClick={() => setSection("refunds")} className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${section === "refunds" ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>
            Refunds {refunds.length > 0 && <span className="ml-1 rounded-full bg-blue-500 px-1.5 text-[10px] text-white">{refunds.length}</span>}
          </button>
          <button onClick={() => setSection("customers")} className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${section === "customers" ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>
            Customers {unsyncedCustomers > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[10px] text-white">{unsyncedCustomers}</span>}
          </button>
          <button onClick={() => setSection("stock")} className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${section === "stock" ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>
            Stock {pendingStockMovements > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[10px] text-white">{pendingStockMovements}</span>}
          </button>
        </div>
      </div>

      {section === "invoices" ? (
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {failedCount + pendingCount > 0 && (
            <div className="mb-4 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-amber-800">{failedCount} failed, {pendingCount} pending invoices</p>
                <p className="text-xs text-amber-600">Re-submit to ZRA Smart Invoice System to achieve compliance</p>
              </div>
              <button onClick={handleRetryAll} disabled={retryingAll} className="btn-primary text-xs">
                {retryingAll ? <><Spinner size={14} /> Retrying…</> : "Retry all failed"}
              </button>
            </div>
          )}

          {invoices.length === 0 ? (
            <EmptyState title="All invoices compliant" description="No failed or pending invoices. Every sale has been fiscalised with ZRA." icon={<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><path d="m9 11 3 3L22 4" /></svg>} />
          ) : (
            <div className="card overflow-hidden">
              <table className="hidden w-full text-sm md:table">
                <thead className="text-left text-xs text-ink-500">
                  <tr className="border-b border-ink-200">
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Local ID</th>
                    <th className="px-4 py-2 text-right font-medium">Total</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Retries</th>
                    <th className="px-4 py-2 font-medium">Error</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-ink-50">
                      <td className="px-4 py-2.5 text-ink-600">{formatDate(inv.created_at)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{inv.localid.slice(0, 12)}…</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(inv.tot_amt ?? 0)}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={inv.sale_status} /></td>
                      <td className="px-4 py-2.5 text-ink-500">{inv.retry_count ?? 0}</td>
                      <td className="px-4 py-2.5 text-xs text-rose-600">{inv.result_message ?? "—"}{inv.last_retry_at && <span className="block text-[10px] text-ink-400">Last: {formatDate(inv.last_retry_at)}</span>}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button onClick={() => handleRetry(inv.id)} disabled={retrying === inv.id} className="btn-primary text-xs">
                          {retrying === inv.id ? <Spinner size={12} /> : "Retry"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="divide-y divide-ink-100 md:hidden">
                {invoices.map((inv) => (
                  <div key={inv.id} className="px-4 py-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold text-ink-900">{formatMoney(inv.tot_amt ?? 0)}</p>
                      <StatusBadge status={inv.sale_status} />
                    </div>
                    <p className="mt-0.5 text-xs text-ink-400">{formatDate(inv.created_at)} · {inv.retry_count ?? 0} retries</p>
                    {inv.result_message && <p className="mt-1 text-xs text-rose-600">{inv.result_message}</p>}
                    <button onClick={() => handleRetry(inv.id)} disabled={retrying === inv.id} className="btn-primary mt-2 text-xs">
                      {retrying === inv.id ? <Spinner size={12} /> : "Retry"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : section === "refunds" ? (
        <RefundsSection fiscalisedSales={fiscalisedSales} refunds={refunds} toasts={toasts} onRefundDone={() => load()} />
      ) : section === "stock" ? (
        <StockMovementsSection movements={stockMovements} toasts={toasts} onReload={() => load()} />
      ) : (
        <CustomersSection customers={customers} unsynced={unsyncedCustomers} onSync={() => load()} toasts={toasts} showModal={showCustomerModal} setShowModal={setShowCustomerModal} />
      )}
    </div>
  );
}

function CustomersSection({ customers, unsynced, onSync, toasts, showModal, setShowModal }: {
  customers: ZraCustomer[]; unsynced: number; onSync: () => void; toasts: Toasts; showModal: boolean; setShowModal: (v: boolean) => void;
}) {
  const [syncing, setSyncing] = useState<string | null>(null);

  async function handleSync(id: string, cust: ZraCustomer) {
    setSyncing(id);
    const result = await registerCustomer({
      customer_name: cust.customer_name,
      customer_tpin: cust.customer_tpin ?? undefined,
      email: cust.email ?? undefined,
      phone: cust.phone ?? undefined,
      address: cust.address ?? undefined,
      is_lpo: cust.is_lpo,
    });
    if (result.ok) {
      const data = result.data as { id?: string } | null;
      await supabase.from("zra_customers").update({
        digitax_id: data?.id ?? null,
        sync_status: "synced",
        synced_at: new Date().toISOString(),
        last_sync_error: null,
      }).eq("id", id);
      toasts.success("Customer registered with ZRA SIS");
    } else {
      await supabase.from("zra_customers").update({
        sync_status: "failed",
        last_sync_error: result.error ?? "Unknown error",
      }).eq("id", id);
      toasts.error(`Sync failed: ${result.error ?? "unknown"}`);
    }
    setSyncing(null);
    onSync();
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-4">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-ink-900">{customers.length} customers · {unsynced} not yet registered with ZRA</p>
          <p className="text-xs text-ink-400">Register customers with the Smart Invoice System for B2B invoicing</p>
        </div>
        <button onClick={() => setShowModal(true)} className="btn-primary text-xs">Add customer</button>
      </div>

      {customers.length === 0 ? (
        <EmptyState title="No customers yet" description="Add customers to register them with ZRA SIS for B2B invoicing." />
      ) : (
        <div className="card overflow-hidden">
          <table className="hidden w-full text-sm md:table">
            <thead className="text-left text-xs text-ink-500">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">TPIN</th>
                <th className="px-4 py-2 font-medium">Phone</th>
                <th className="px-4 py-2 font-medium">Sync status</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {customers.map((c) => (
                <tr key={c.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 font-medium text-ink-900">{c.customer_name}{c.is_lpo && <span className="ml-2 chip bg-blue-100 text-blue-700">LPO</span>}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{c.customer_tpin ?? "—"}</td>
                  <td className="px-4 py-2.5 text-ink-600">{c.phone ?? "—"}</td>
                  <td className="px-4 py-2.5"><SyncBadge status={c.sync_status} /></td>
                  <td className="px-4 py-2.5 text-right">
                    {c.sync_status !== "synced" && (
                      <button onClick={() => handleSync(c.id, c)} disabled={syncing === c.id} className="btn-primary text-xs">
                        {syncing === c.id ? <Spinner size={12} /> : "Register"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {customers.map((c) => (
              <div key={c.id} className="px-4 py-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-ink-900">{c.customer_name}</p>
                  <SyncBadge status={c.sync_status} />
                </div>
                <p className="mt-0.5 text-xs text-ink-400">{c.customer_tpin ?? "No TPIN"} · {c.phone ?? "No phone"}</p>
                {c.sync_status !== "synced" && (
                  <button onClick={() => handleSync(c.id, c)} disabled={syncing === c.id} className="btn-primary mt-2 text-xs">
                    {syncing === c.id ? <Spinner size={12} /> : "Register with ZRA"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {showModal && <AddCustomerModal onClose={() => setShowModal(false)} onCreated={() => { setShowModal(false); onSync(); }} toasts={toasts} />}
    </div>
  );
}

function AddCustomerModal({ onClose, onCreated, toasts }: { onClose: () => void; onCreated: () => void; toasts: Toasts }) {
  const [form, setForm] = useState({ customer_name: "", customer_tpin: "", email: "", phone: "", address: "", is_lpo: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    if (!form.customer_name.trim()) { setError("Customer name is required"); return; }
    setSaving(true); setError(null);
    const { error: dbErr } = await supabase.from("zra_customers").insert({
      customer_name: form.customer_name.trim(),
      customer_tpin: form.customer_tpin.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      is_lpo: form.is_lpo,
      sync_status: "pending",
    });
    if (dbErr) { setError(dbErr.message); setSaving(false); return; }
    toasts.success("Customer added. Register with ZRA from the list.");
    onCreated();
  }

  return (
    <Modal open onClose={onClose} title="Add customer" size="sm">
      <div className="space-y-3">
        <div>
          <span className="label">Customer name *</span>
          <input className="input" value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} placeholder="e.g. ABC Trading Ltd" autoFocus />
        </div>
        <div>
          <span className="label">TPIN</span>
          <input className="input" value={form.customer_tpin} onChange={(e) => setForm({ ...form, customer_tpin: e.target.value })} placeholder="e.g. 1012345678" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="label">Phone</span>
            <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. 0971234567" />
          </div>
          <div>
            <span className="label">Email</span>
            <input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="e.g. info@abc.co.zm" />
          </div>
        </div>
        <div>
          <span className="label">Address</span>
          <input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="e.g. Lusaka" />
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={form.is_lpo} onChange={(e) => setForm({ ...form, is_lpo: e.target.checked })} className="rounded" />
          Local Purchase Order (LPO) customer
        </label>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={handleSubmit} disabled={saving}>
            {saving ? <Spinner size={16} /> : "Add customer"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function RefundsSection({ fiscalisedSales, refunds, toasts, onRefundDone }: {
  fiscalisedSales: ZraInvoice[]; refunds: ZraInvoice[]; toasts: Toasts; onRefundDone: () => void;
}) {
  const [refunding, setRefunding] = useState<string | null>(null);
  const [selected, setSelected] = useState<ZraInvoice | null>(null);
  const [reason, setReason] = useState("");

  async function handleRefund(inv: ZraInvoice, refundReason: string) {
    setRefunding(inv.id);
    const result = await processRefund(inv.id, refundReason || undefined);
    if (result.ok) {
      toasts.success("Credit note issued and fiscalised with ZRA");
      setSelected(null); setReason("");
    } else {
      toasts.error(`Refund failed: ${result.error ?? "unknown"}`);
    }
    setRefunding(null);
    onRefundDone();
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-4">
      <div className="mb-4">
        <p className="text-sm font-semibold text-ink-900">Credit notes / refunds</p>
        <p className="text-xs text-ink-400">Issue a credit note for a fiscalised sale. The refund is submitted to ZRA as a negative invoice.</p>
      </div>

      {refunds.length > 0 && (
        <div className="mb-4 card overflow-hidden">
          <div className="border-b border-ink-200 bg-ink-50 px-4 py-2"><p className="text-xs font-semibold text-ink-700">Recent credit notes ({refunds.length})</p></div>
          <table className="hidden w-full text-sm md:table">
            <thead className="text-left text-xs text-ink-500"><tr className="border-b border-ink-200"><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Refund ID</th><th className="px-4 py-2 text-right font-medium">Amount</th><th className="px-4 py-2 font-medium">Status</th></tr></thead>
            <tbody className="divide-y divide-ink-100">
              {refunds.map((r) => (
                <tr key={r.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 text-ink-600">{formatDate(r.created_at)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{r.localid.slice(0, 14)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-rose-600">{formatMoney(r.tot_amt ?? 0)}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={r.sale_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {refunds.map((r) => (
              <div key={r.id} className="px-4 py-3">
                <div className="flex items-center justify-between"><p className="font-mono text-xs text-ink-500">{r.localid.slice(0, 14)}</p><StatusBadge status={r.sale_status} /></div>
                <p className="mt-0.5 text-sm font-semibold text-rose-600">{formatMoney(r.tot_amt ?? 0)} · {formatDate(r.created_at)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="mb-2 text-xs font-semibold text-ink-600">Select a fiscalised sale to refund</p>
      {fiscalisedSales.length === 0 ? (
        <EmptyState title="No fiscalised sales available" description="Once sales are fiscalised with ZRA, they can be refunded here." />
      ) : (
        <div className="card overflow-hidden">
          <table className="hidden w-full text-sm md:table">
            <thead className="text-left text-xs text-ink-500"><tr className="border-b border-ink-200"><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Local ID</th><th className="px-4 py-2 text-right font-medium">Total</th><th className="px-4 py-2 font-medium">Items</th><th className="px-4 py-2"></th></tr></thead>
            <tbody className="divide-y divide-ink-100">
              {fiscalisedSales.map((s) => (
                <tr key={s.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 text-ink-600">{formatDate(s.created_at)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{s.localid.slice(0, 12)}…</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(s.tot_amt ?? 0)}</td>
                  <td className="px-4 py-2.5 text-ink-600">{s.tot_item_cnt ?? s.lines.length}</td>
                  <td className="px-4 py-2.5 text-right"><button className="btn-ghost text-xs text-rose-600" onClick={() => setSelected(s)}>Refund</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {fiscalisedSales.map((s) => (
              <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink-900">{formatMoney(s.tot_amt ?? 0)}</p><p className="text-xs text-ink-400">{formatDate(s.created_at)} · {s.tot_item_cnt ?? s.lines.length} items</p></div>
                <button className="btn-ghost text-xs text-rose-600" onClick={() => setSelected(s)}>Refund</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {selected && (
        <Modal open onClose={() => { setSelected(null); setReason(""); }} title="Issue credit note" size="sm">
          <div className="space-y-4">
            <div className="rounded-lg bg-ink-50 p-3">
              <p className="text-xs text-ink-500">Refunding sale</p>
              <p className="text-lg font-bold text-ink-900">{formatMoney(selected.tot_amt ?? 0)}</p>
              <p className="text-xs text-ink-400">{selected.localid} · {selected.tot_item_cnt ?? selected.lines.length} items</p>
            </div>
            <div>
              <span className="label">Reason for refund</span>
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer return, damaged goods" autoFocus />
            </div>
            <p className="text-xs text-amber-600">This will create a negative invoice and submit it to ZRA as a credit note.</p>
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => { setSelected(null); setReason(""); }} disabled={refunding === selected.id}>Cancel</button>
              <button className="btn-primary" onClick={() => handleRefund(selected, reason)} disabled={refunding === selected.id}>
                {refunding === selected.id ? <><Spinner size={16} /> Processing…</> : "Issue credit note"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function StockMovementsSection({ movements, toasts, onReload }: {
  movements: ZraStockMovement[]; toasts: Toasts; onReload: () => void;
}) {
  const [reporting, setReporting] = useState<string | null>(null);

  async function handleReport(mv: ZraStockMovement) {
    setReporting(mv.id);
    const result = await reportStockMovement({
      item_code: mv.item_code ?? mv.item_id,
      quantity: Number(mv.quantity),
      action: mv.action as "ADD" | "SUBTRACT",
      movement_type: mv.movement_type,
    });
    if (result.ok) {
      await supabase.from("zra_stock_movements").update({
        status: "reported", result_message: null, reported_at: new Date().toISOString(),
      }).eq("id", mv.id);
      toasts.success("Stock movement reported to ZRA");
    } else {
      await supabase.from("zra_stock_movements").update({
        status: "failed", result_message: result.error ?? "Unknown error",
      }).eq("id", mv.id);
      toasts.error(`Report failed: ${result.error ?? "unknown"}`);
    }
    setReporting(null);
    onReload();
  }

  async function handleReportAll() {
    const pending = movements.filter((m) => m.status === "pending");
    if (pending.length === 0) return;
    for (const mv of pending) {
      await handleReport(mv);
    }
  }

  const pendingCount = movements.filter((m) => m.status === "pending").length;

  return (
    <div className="flex-1 overflow-y-auto p-3 sm:p-4">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-ink-900">Stock movement reporting</p>
          <p className="text-xs text-ink-400">Report stock adjustments to ZRA Smart Invoice System as required by fiscal regulations</p>
        </div>
        {pendingCount > 0 && (
          <button onClick={handleReportAll} className="btn-primary text-xs">Report all pending ({pendingCount})</button>
        )}
      </div>

      {movements.length === 0 ? (
        <EmptyState title="No stock movements recorded" description="Stock adjustments made in the Inventory tab will appear here for ZRA reporting." icon={<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" /></svg>} />
      ) : (
        <div className="card overflow-hidden">
          <table className="hidden w-full text-sm md:table">
            <thead className="text-left text-xs text-ink-500"><tr className="border-b border-ink-200"><th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Item code</th><th className="px-4 py-2 text-right font-medium">Qty</th><th className="px-4 py-2 font-medium">Action</th><th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2 font-medium">Message</th><th className="px-4 py-2"></th></tr></thead>
            <tbody className="divide-y divide-ink-100">
              {movements.map((m) => (
                <tr key={m.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 text-ink-600">{formatDate(m.created_at)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{m.item_code ?? m.item_id}</td>
                  <td className={`px-4 py-2.5 text-right font-mono font-semibold ${Number(m.quantity) >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{Number(m.quantity) >= 0 ? "+" : ""}{m.quantity}</td>
                  <td className="px-4 py-2.5"><span className="chip bg-ink-100 text-ink-600">{m.action}</span></td>
                  <td className="px-4 py-2.5"><MovementStatusBadge status={m.status} /></td>
                  <td className="px-4 py-2.5 text-xs text-ink-500">{m.result_message ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right">
                    {m.status === "pending" && (
                      <button onClick={() => handleReport(m)} disabled={reporting === m.id} className="btn-primary text-xs">
                        {reporting === m.id ? <Spinner size={12} /> : "Report"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {movements.map((m) => (
              <div key={m.id} className="px-4 py-3">
                <div className="flex items-center justify-between"><p className="font-mono text-xs text-ink-500">{m.item_code ?? m.item_id}</p><MovementStatusBadge status={m.status} /></div>
                <p className="mt-0.5 text-sm font-semibold text-ink-900">{m.action} {m.quantity} units · {formatDate(m.created_at)}</p>
                {m.status === "pending" && (
                  <button onClick={() => handleReport(m)} disabled={reporting === m.id} className="btn-primary mt-2 text-xs">
                    {reporting === m.id ? <Spinner size={12} /> : "Report to ZRA"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function MovementStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    reported: "bg-brand-100 text-brand-700",
    pending: "bg-amber-100 text-amber-700",
    failed: "bg-rose-100 text-rose-700",
  };
  return <span className={`chip ${map[status] ?? "bg-ink-100 text-ink-600"}`}>{status}</span>;
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    failed: "bg-rose-100 text-rose-700",
    pending: "bg-amber-100 text-amber-700",
    payment_pending: "bg-blue-100 text-blue-700",
    fiscalised: "bg-brand-100 text-brand-700",
  };
  return <span className={`chip ${map[status] ?? "bg-ink-100 text-ink-600"}`}>{status.replace("_", " ")}</span>;
}

function SyncBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    synced: "bg-brand-100 text-brand-700",
    pending: "bg-amber-100 text-amber-700",
    failed: "bg-rose-100 text-rose-700",
  };
  return <span className={`chip ${map[status] ?? "bg-ink-100 text-ink-600"}`}>{status}</span>;
}

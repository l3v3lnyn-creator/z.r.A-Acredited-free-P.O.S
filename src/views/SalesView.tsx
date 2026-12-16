import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { supabase } from "../lib/supabase";
import type { ZraInvoice } from "../lib/types";
import { formatMoney, formatDate, round2 } from "../lib/money";
import { getSaleDetails, buildZraReceiptUrl, type SaleDetailsResult } from "../lib/zra";
import { printReceipt, printCreditSlip, type ReceiptPrintData } from "../lib/printer";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { ListPageSkeleton } from "../components/Skeleton";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { usePrinterSettings } from "../hooks/usePrinterSettings";
import { localInvoices } from "../lib/repo/reports";
import { createRefund, deleteInvoice, markInvoicePaid, type PaymentMethod } from "../lib/repo/invoices";
import { getActiveStoreId } from "../lib/activeStore";
import { useAuth } from "../hooks/useAuth";
import { useRolePermissions } from "../hooks/useRolePermissions";
import { hasPrivilege } from "../lib/permissions";
import type { LocalInvoice } from "../lib/db";
import { db } from "../lib/db";
import type { VatCategory } from "../lib/types";
import type { Toasts } from "../hooks/useToasts";

export function SalesView({ toasts }: { toasts: Toasts }) {
  const { locationId } = useActiveLocation();
  const auth = useAuth();
  const storeId = getActiveStoreId();
  const { permissions } = useRolePermissions(storeId ?? "");
  const canRefund = !permissions || (auth.user ? hasPrivilege(permissions, auth.user.role, "sales", "refund") : true);
  const [sales, setSales] = useState<ZraInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ZraInvoice | null>(null);
  const [refunding, setRefunding] = useState<ZraInvoice | null>(null);
  const [paying, setPaying] = useState<ZraInvoice | null>(null);
  const [filter, setFilter] = useState<"all" | "fiscalised" | "pending" | "failed" | "not_required" | "credit">("all");
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) { setSales([]); setLoading(false); return; }
    setLoading(true);

    // Cache-first: always load local data first
    const cached = await localInvoices(storeId, { locationId });
    setSales(cached);
    setLoading(false);
    if (cached.length > 0) setError(null);

    // Background refresh from Supabase if online. Keep cached sales on screen;
    // only surface the error when there was nothing local to show.
    if (typeof navigator !== "undefined" && navigator.onLine !== false) {
      try {
        let q = supabase.from("zra_invoices").select("*").order("created_at", { ascending: false }).limit(200);
        if (locationId && locationId !== "all") q = q.eq("location_id", locationId);
        const { data, error } = await q;
        if (error) {
          if (cached.length === 0) setError(error.message);
        } else {
          setError(null);
          setSales((data as ZraInvoice[]) ?? []);
        }
      } catch (err) {
        if (cached.length === 0) {
          setError(err instanceof Error ? err.message : "Could not refresh sales");
        }
      }
    }
  }, [locationId]);

  useEffect(() => { void load(); }, [load]);

  const deleteSale = async (sale: ZraInvoice) => {
    if (!window.confirm("Are you sure? This will permanently delete the sale record.")) return;
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setClearing(true);
    try {
      await deleteInvoice(storeId, sale.id);
      toasts.success("Sale deleted");
      setSelected(null);
      await load();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to delete sale");
    } finally {
      setClearing(false);
    }
  };

  const recordPayment = async (sale: ZraInvoice, amount: number, method: PaymentMethod) => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setClearing(true);
    try {
      const fresh = await db.invoices.get(sale.id);
      await markInvoicePaid(storeId, {
        id: sale.id,
        localid: sale.localid,
        balance_due: Number(fresh?.balance_due ?? sale.balance_due ?? sale.tot_amt ?? 0),
        tot_amt: Number(fresh?.tot_amt ?? sale.tot_amt ?? 0),
      }, method, amount);
      const updated = await db.invoices.get(sale.id);
      const remaining = Number(updated?.balance_due ?? 0);
      toasts.success(remaining > 0.005
        ? `Payment recorded — ${formatMoney(remaining)} still due`
        : "Sale settled in full");
      setPaying(null);
      setSelected(null);
      await load();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Failed to update sale");
    } finally {
      setClearing(false);
    }
  };

  const filtered = useMemo(() => {
    if (filter === "all") return sales;
    if (filter === "credit") return sales.filter((s) => s.payment_status === "credit" || (s.balance_due ?? 0) > 0);
    return sales.filter((s) => s.sale_status === filter);
  }, [sales, filter]);

  const summary = useMemo(() => ({
    count: sales.length,
    total: sales.reduce((s, x) => s + (x.tot_amt ?? 0), 0),
    fiscalised: sales.filter((s) => s.sale_status === "fiscalised").length,
    notRequired: sales.filter((s) => s.sale_status === "not_required").length,
    credit: sales.filter((s) => s.payment_status === "credit" || (s.balance_due ?? 0) > 0).length,
  }), [sales]);

  if (loading) return <ListPageSkeleton rows={8} cols={7} />;

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar gap-2">
        <div>
          <p className="eyebrow">Transactions · History</p>
          <div className="mt-0.5 flex items-baseline gap-2">
            <h2 className="font-display text-xl font-bold tracking-[-0.03em] text-ink-900">Sales history</h2>
            <span className="hidden text-[11px] font-medium text-ink-400 sm:inline">{summary.count} sales · {formatMoney(summary.total)} · {summary.fiscalised} fiscalised{summary.notRequired > 0 ? ` · ${summary.notRequired} local` : ""}</span>
          </div>
        </div>
        <div className="ml-auto flex gap-1 rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
          {(["all", "fiscalised", "pending", "failed", "not_required", "credit"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold capitalize transition ${filter === f ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>{f === "not_required" ? "local" : f}</button>
          ))}
        </div>
      </div>
      {error ? <EmptyState title="Could not load sales" description={error} /> : filtered.length === 0 ? (
        <EmptyState title="No sales yet" description="Completed sales will appear here." />
      ) : (
        <div className="flex-1 overflow-y-auto">
          <table className="hidden w-full text-sm md:table">
            <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2 font-medium">Date</th><th className="px-4 py-2 font-medium">Local ID</th>
                <th className="px-4 py-2 font-medium">Items</th><th className="px-4 py-2 text-right font-medium">Taxable</th>
                <th className="px-4 py-2 text-right font-medium">VAT</th><th className="px-4 py-2 text-right font-medium">Total</th>
                <th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2 font-medium">MRC</th><th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {filtered.map((s) => (
                <tr key={s.id} className="cursor-pointer hover:bg-ink-50" onClick={() => setSelected(s)}>
                  <td className="px-4 py-2.5 text-ink-600">{formatDate(s.created_at)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{s.localid.slice(0, 8)}…</td>
                  <td className="px-4 py-2.5 text-ink-700">{s.tot_item_cnt ?? s.lines.length}</td>
                  <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(s.tot_taxbl_amt ?? 0)}</td>
                  <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(s.tot_tax_amt ?? 0)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(s.tot_amt ?? 0)}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={s.sale_status} /></td>
                  <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{s.mrc_no ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right text-ink-400">›</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {filtered.map((s) => (
              <div key={s.id} className="cursor-pointer px-4 py-3 hover:bg-ink-50" onClick={() => setSelected(s)}>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-ink-900">{formatMoney(s.tot_amt ?? 0)}</p>
                    {(s.payment_status === "credit" || (s.balance_due ?? 0) > 0) && (
                      <p className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">Balance: {formatMoney(s.balance_due ?? 0)}</p>
                    )}
                  </div>
                  <StatusBadge status={s.sale_status} />
                </div>
                <p className="mt-0.5 text-xs text-ink-400">{formatDate(s.created_at)} · {s.tot_item_cnt ?? s.lines.length} items</p>
              </div>
            ))}
          </div>
        </div>
      )}
      {selected && (
        <ReceiptModal
          sale={selected}
          onClose={() => { setSelected(null); setConfirmClear(false); }}
          onClear={() => setConfirmClear(true)}
          confirmClear={confirmClear}
          clearing={clearing}
          onConfirmClear={() => deleteSale(selected)}
          onCancelClear={() => setConfirmClear(false)}
          onMarkPaid={() => setPaying(selected)}
          onRefund={canRefund && !selected.refund ? () => setRefunding(selected) : undefined}
        />
      )}
      {paying && (
        <PaymentDialog
          sale={paying}
          busy={clearing}
          onClose={() => setPaying(null)}
          onSubmit={(amount, method) => void recordPayment(paying, amount, method)}
        />
      )}
      {refunding && (
        <RefundDialog
          sale={refunding}
          cashierName={auth.user?.fullName ?? "Cashier"}
          zraEnabled={refunding.sale_status !== "not_required"}
          onClose={() => setRefunding(null)}
          onDone={async (refundInvoice) => {
            setRefunding(null);
            setSelected(refundInvoice);
            toasts.success("Refund issued — credit note created");
            await load();
          }}
        />
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = { fiscalised: "bg-brand-100 text-brand-700", pending: "bg-amber-100 text-amber-700", failed: "bg-rose-100 text-rose-700", payment_pending: "bg-blue-100 text-blue-700", not_required: "bg-ink-100 text-ink-600" };
  const label: Record<string, string> = { not_required: "local receipt", payment_pending: "payment pending" };
  return <span className={`chip ${map[status] ?? "bg-ink-100 text-ink-600"}`}>{label[status] ?? status.replace("_", " ")}</span>;
}

function ReceiptModal({ sale, onClose, onClear, confirmClear, clearing, onConfirmClear, onCancelClear, onMarkPaid, onRefund }: {
  sale: ZraInvoice; onClose: () => void; onClear: () => void; confirmClear: boolean; clearing: boolean;
  onConfirmClear: () => void; onCancelClear: () => void; onMarkPaid: () => void; onRefund?: () => void;
}) {
  const { printer, loading: printerLoading } = usePrinterSettings();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [saleDetails, setSaleDetails] = useState<SaleDetailsResult | null>(null);
  const [printing, setPrinting] = useState(false);
  const [slipPrinting, setSlipPrinting] = useState(false);
  const [printResult, setPrintResult] = useState<{ kind: "success" | "error"; message: string; detail?: string } | null>(null);
  const [slipResult, setSlipResult] = useState<{ kind: "success" | "error"; message: string; detail?: string } | null>(null);
  const [showSystemFallback, setShowSystemFallback] = useState(false);

  useEffect(() => {
    let active = true;
    if (sale.sale_status === "not_required") {
      setSaleDetails(null);
      setQrDataUrl(null);
      return () => { active = false; };
    }
    (async () => {
      const details = await getSaleDetails(sale.id);
      if (!active) return;
      setSaleDetails(details);

      let url = details.receipt_url ?? sale.receipt_url ?? null;
      if (!url && (details.receipt_signature ?? sale.rcpt_sign)) {
        const { data: cfg } = await supabase.from("zra_public_config").select("branch_id, environment").order("created_at", { ascending: false }).limit(1).maybeSingle();
        const c = cfg as { branch_id?: string; environment?: string } | null;
        if (c?.branch_id) {
          url = buildZraReceiptUrl(sale.tpin, c.branch_id, (details.receipt_signature ?? sale.rcpt_sign) as string, c.environment === "sandbox");
        }
      }
      const qrSource = url || sale.localid;
      if (qrSource) {
        QRCode.toDataURL(qrSource, { margin: 1, width: 280, errorCorrectionLevel: "M" })
          .then((d) => { if (active) setQrDataUrl(d); })
          .catch(() => {});
      }
    })();
    return () => { active = false; };
  }, [sale.id, sale.tpin, sale.rcpt_sign, sale.receipt_url, sale.localid, sale.sale_status]);

  const taxSummary = (saleDetails?.sales_tax_summary ?? sale.sales_tax_summary) as Array<{ tax_rate: string; tax_amount: number; taxable_amount: number }> | null;
  const serialNumber = saleDetails?.serial_number ?? sale.serial_number ?? null;
  const receiptNumber = saleDetails?.receipt_number ?? sale.rcpt_no ?? null;

  const printData: ReceiptPrintData = {
    invoiceId: sale.id,
    lines: sale.lines.map((line) => {
      const unitPrice = Number(line.recommendedRetail ?? 0);
      const lineTotal = Number(line.lineTotal ?? unitPrice * Number(line.qty || 0));
      return {
        description: line.description ?? line.plu,
        qty: Number(line.qty) || 0,
        unitPrice: unitPrice || (lineTotal / Math.max(1, Number(line.qty) || 1)),
        lineTotal,
        vat: undefined,
      };
    }),
    subtotal: Number(sale.tot_amt ?? 0),
    taxable: Number(sale.tot_taxbl_amt ?? 0),
    tax: Number(sale.tot_tax_amt ?? 0),
    total: Number(sale.tot_amt ?? 0),
    paymentMethod: "",
    tendered: 0,
    change: 0,
    tpin: sale.tpin,
    rcptNo: receiptNumber,
    sdcId: sale.sdc_id,
    mrcNo: sale.mrc_no,
    intrlData: sale.intrl_data,
    rcptSign: sale.rcpt_sign,
    resultDt: sale.result_dt,
    fiscalised: sale.sale_status === "fiscalised",
    zraEnabled: sale.sale_status !== "not_required",
    createdAt: sale.created_at,
    receiptUrl: saleDetails?.receipt_url ?? sale.receipt_url,
    serialNumber,
    salesTaxSummary: taxSummary,
    saleNumber: sale.sale_number,
    brandName: "LUSAKA RETAIL",
    footerText: "Thank you for shopping with us!",
    cashierName: sale.user_name,
    localReceiptNo: sale.local_receipt_no ?? null,
    refund: sale.refund,
    refundReason: sale.refund_reason ?? null,
    originalReceiptNo: null,
    syncPending: (sale as unknown as LocalInvoice).sync_state === "pending",
  };

  const handlePrint = async (forceBrowser = false) => {
    if (printing) return;
    setPrinting(true);
    setPrintResult(null);
    setShowSystemFallback(false);
    try {
      const result = await printReceipt(printData, printer, { qrDataUrl, forceBrowser });
      setPrintResult({ kind: result.ok ? "success" : "error", message: result.message, detail: result.detail });
      if (!result.ok && result.fallbackAvailable) setShowSystemFallback(true);
    } catch (err) {
      setPrintResult({ kind: "error", message: "The receipt could not be printed.", detail: err instanceof Error ? err.message : String(err) });
      setShowSystemFallback(true);
    } finally {
      setPrinting(false);
    }
  };

  const balanceDue = Number(sale.balance_due ?? 0);

  const handlePrintCreditSlip = async () => {
    if (slipPrinting || balanceDue <= 0) return;
    setSlipPrinting(true);
    setSlipResult(null);
    try {
      const total = Number(sale.tot_amt ?? 0);
      const result = await printCreditSlip(
        {
          slipNo: String(sale.local_receipt_no ?? sale.rcpt_no ?? sale.localid.slice(0, 8)),
          date: sale.created_at,
          cashierName: sale.user_name,
          customerName: sale.customer_name?.trim() || "Customer",
          items: sale.lines.map((line) => {
            const qty = Number(line.qty) || 0;
            const lineTotal = Number(line.lineTotal ?? 0);
            const unitPrice = Number(line.unitPrice ?? (qty > 0 ? lineTotal / qty : lineTotal));
            return { description: line.description ?? line.plu, qty, unitPrice, lineTotal };
          }),
          total,
          paid: round2(total - balanceDue),
          balanceDue,
          footerText: "Please settle the balance at your earliest convenience.",
        },
        printer,
      );
      setSlipResult({ kind: result.ok ? "success" : "error", message: result.message, detail: result.detail });
    } catch (err) {
      setSlipResult({
        kind: "error",
        message: "The credit slip could not be printed.",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSlipPrinting(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={sale.refund ? "Credit note" : "Receipt"} size="sm">
      <div className="rounded-lg border border-dashed border-ink-300 bg-white p-4 font-mono text-xs text-ink-800">
        <div className="text-center"><p className="font-bold">LUSAKA RETAIL</p><p>Plot 123, Cairo Road</p><p>Lusaka, Zambia</p>{sale.tpin && <p>TPIN: {sale.tpin}</p>}{sale.refund && <p className="font-bold text-rose-600">*** CREDIT NOTE ***</p>}</div>
        <div className="my-2 border-t border-dashed border-ink-300" />
        <div className="flex justify-between"><span>{sale.refund ? "Credit note #" : "Receipt #"}</span><span>{sale.local_receipt_no ?? sale.localid.slice(0, 12)}</span></div>
        {sale.refund && sale.refund_reason && <div className="flex justify-between"><span>Reason</span><span className="text-right">{sale.refund_reason}</span></div>}
        {receiptNumber != null && <div className="flex justify-between"><span>{sale.sale_status === "not_required" ? "Local receipt" : "ZRA Receipt"}</span><span>{receiptNumber}</span></div>}
        {serialNumber && <div className="flex justify-between"><span>Serial</span><span>{serialNumber}</span></div>}
        <div className="flex justify-between"><span>Date</span><span>{formatDate(sale.created_at)}</span></div>
        <div className="my-2 border-t border-dashed border-ink-300" />
        <table className="w-full">
          <thead><tr className="text-left text-ink-500"><th className="font-medium">Item</th><th className="text-right font-medium">Qty</th><th className="text-right font-medium">Total</th></tr></thead>
          <tbody>
            {sale.lines.map((l, i) => (<tr key={i}><td className="py-0.5">{l.description ?? l.plu}</td><td className="py-0.5 text-right">{l.qty}</td><td className="py-0.5 text-right">{formatMoney(l.lineTotal ?? 0)}</td></tr>))}
          </tbody>
        </table>
        <div className="my-2 border-t border-dashed border-ink-300" />
        <div className="flex justify-between"><span>Taxable</span><span>{formatMoney(sale.tot_taxbl_amt ?? 0)}</span></div>
        {taxSummary && taxSummary.length > 0 ? (
          taxSummary.map((t, i) => (
            <div key={i} className="flex justify-between"><span>VAT {t.tax_rate}</span><span>{formatMoney(t.tax_amount)}</span></div>
          ))
        ) : (
          <div className="flex justify-between"><span>VAT</span><span>{formatMoney(sale.tot_tax_amt ?? 0)}</span></div>
        )}
        <div className="flex justify-between font-bold"><span>TOTAL</span><span>{formatMoney(sale.tot_amt ?? 0)}</span></div>
        {balanceDue > 0 && (
          <div className="flex justify-between font-bold text-rose-700"><span>BALANCE DUE</span><span>{formatMoney(balanceDue)}</span></div>
        )}
        <div className="my-2 border-t border-dashed border-ink-300" />
        {qrDataUrl && sale.sale_status !== "not_required" && (
          <div className="flex justify-center my-2"><img src={qrDataUrl} width={140} height={140} alt="ZRA QR Code" /></div>
        )}
        <div className="text-center"><p>Status: <span className="font-bold">{sale.sale_status === "not_required" ? "LOCAL RECEIPT (ZRA OFF)" : sale.sale_status.toUpperCase()}</span></p>
          {sale.mrc_no && <p>MRC: {sale.mrc_no}</p>}{sale.sdc_id && <p>SDC: {sale.sdc_id}</p>}
          {sale.intrl_data && <p className="break-all">Internal: {sale.intrl_data}</p>}{sale.rcpt_sign && <p className="break-all">Sign: {sale.rcpt_sign}</p>}
        </div>
        <div className="mt-3 text-center text-[10px] text-ink-400">Thank you for shopping with us!</div>
      </div>
      <div className="mt-4 space-y-3">
        {printResult && (
          <div className={`rounded-lg border p-3 text-xs ${printResult.kind === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
            <p className="font-semibold">{printResult.kind === "success" ? "Receipt sent" : "Could not print"}</p>
            <p className="mt-0.5">{printResult.message}</p>
            {printResult.detail && <p className="mt-1 opacity-80">{printResult.detail}</p>}
          </div>
        )}
        {slipResult && (
          <div className={`rounded-lg border p-3 text-xs ${slipResult.kind === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
            <p className="font-semibold">{slipResult.kind === "success" ? "Credit slip sent" : "Could not print the credit slip"}</p>
            <p className="mt-0.5">{slipResult.message}</p>
            {slipResult.detail && <p className="mt-1 opacity-80">{slipResult.detail}</p>}
          </div>
        )}
        {confirmClear ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
            <p className="text-sm font-semibold text-rose-800">Clear this sale?</p>
            <p className="mt-0.5 text-xs text-rose-600">This permanently removes the sale record and its line items. This cannot be undone.</p>
            <div className="mt-3 flex justify-end gap-2">
              <button className="btn-ghost text-xs" onClick={onCancelClear} disabled={clearing}>Cancel</button>
              <button className="btn-danger text-xs" onClick={onConfirmClear} disabled={clearing}>
                {clearing ? <Spinner size={14} /> : null}Yes, clear it
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            {!sale.refund && (
              <button className="btn-ghost text-xs text-rose-600 hover:bg-rose-50" onClick={onClear} title="Remove this sale record without refunding it">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M10 11v6M14 11v6" /></svg>
                Clear sale
              </button>
            )}
            {(sale.payment_status === "credit" || Number(sale.balance_due ?? 0) > 0) && (
              <button className="btn-outline text-xs" onClick={onMarkPaid} title="Record a full or part payment">
                Record payment
              </button>
            )}
            {balanceDue > 0 && (
              <button
                className="btn-outline text-xs"
                onClick={() => void handlePrintCreditSlip()}
                disabled={slipPrinting || printerLoading}
                title="Print the customer's credit slip"
              >
                {slipPrinting ? <Spinner size={14} /> : null}
                {slipPrinting ? "Printing…" : "Credit slip"}
              </button>
            )}
            {onRefund && (
              <button className="btn-outline text-xs" onClick={onRefund} title="Return items and create a credit note">
                Refund
              </button>
            )}
            {showSystemFallback && (
              <button className="btn-outline text-xs" onClick={() => void handlePrint(true)} disabled={printing || printerLoading}>
                Use system print
              </button>
            )}
            <button className="btn-ghost text-xs" onClick={() => void handlePrint(false)} disabled={printing || printerLoading}>
              {printing ? <Spinner size={14} /> : null}
              {printing ? "Printing…" : "Print"}
            </button>
            <button className="btn-primary text-xs" onClick={onClose}>Done</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function RefundDialog({ sale, cashierName, zraEnabled, onClose, onDone }: {
  sale: ZraInvoice;
  cashierName: string;
  zraEnabled: boolean;
  onClose: () => void;
  onDone: (invoice: ZraInvoice) => void | Promise<void>;
}) {
  const lines = useMemo(
    () =>
      sale.lines.map((line, index) => {
        const qty = Number(line.qty) || 0;
        const unitPrice = Number(line.unitPrice ?? line.recommendedRetail ?? (qty > 0 ? Number(line.lineTotal ?? 0) / qty : 0));
        return {
          index,
          plu: line.plu,
          name: line.description ?? line.plu,
          sold: qty,
          unitPrice,
          vatCat: (line.vatCat ?? "STANDARD_RATED") as VatCategory,
          productId: line.productId,
        };
      }),
    [sale.lines],
  );

  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refundLines = lines
    .map((line) => ({
      ...line,
      qty: Math.min(line.sold, Math.max(0, Number(quantities[line.index]) || 0)),
    }))
    .filter((line) => line.qty > 0);

  const total = refundLines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);

  const refundAll = () =>
    setQuantities(Object.fromEntries(lines.map((line) => [line.index, String(line.sold)])));

  const submit = async () => {
    if (refundLines.length === 0) {
      setError("Enter a quantity to return.");
      return;
    }
    const storeId = getActiveStoreId();
    if (!storeId) {
      setError("No active store.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await createRefund({
        storeId,
        original: sale as unknown as LocalInvoice,
        lines: refundLines.map((line) => ({
          plu: line.plu,
          productId: line.productId,
          description: line.name,
          qty: line.qty,
          unitPrice: line.unitPrice,
          vatCat: line.vatCat,
        })),
        reason: reason.trim() || "Customer return",
        cashierName,
        zraEnabled,
        refundMethod: method,
      });
      await onDone(result.invoice as unknown as ZraInvoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not issue the refund.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Refund sale" size="sm">
      <div className="space-y-3">
        <div className="rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-600">
          Original receipt{" "}
          <span className="font-mono font-semibold text-ink-800">
            {sale.local_receipt_no ?? sale.localid.slice(0, 12)}
          </span>
        </div>

        <div className="max-h-[38dvh] overflow-y-auto rounded-lg border border-ink-200">
          <table className="w-full text-xs">
            <thead className="bg-ink-50 text-left text-[10px] uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-2 py-1.5">Item</th>
                <th className="px-2 py-1.5 text-right">Price</th>
                <th className="px-2 py-1.5 text-right">Sold</th>
                <th className="px-2 py-1.5 text-right">Return</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {lines.map((line) => (
                <tr key={line.index}>
                  <td className="px-2 py-1.5 text-ink-800">{line.name}</td>
                  <td className="px-2 py-1.5 text-right text-ink-600">{formatMoney(line.unitPrice)}</td>
                  <td className="px-2 py-1.5 text-right text-ink-600">{line.sold}</td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      aria-label={`Refund quantity for ${line.name}`}
                      type="number"
                      min={0}
                      max={line.sold}
                      step={1}
                      className="input w-16 py-1 text-right text-xs"
                      value={quantities[line.index] ?? "0"}
                      onChange={(e) => setQuantities((q) => ({ ...q, [line.index]: e.target.value }))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <button type="button" className="btn-ghost px-2 py-1 text-[11px]" onClick={refundAll}>
            Refund all
          </button>
          <span className="ml-auto text-ink-500">Refund total</span>
          <span className="text-base font-bold text-ink-900">{formatMoney(total)}</span>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="refund-reason">
            Refund reason
          </label>
          <input
            id="refund-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Wrong size, damaged, customer changed mind"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="refund-method">
            Refund method
          </label>
          <select
            id="refund-method"
            className="input"
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="mobile_money">Mobile money</option>
            <option value="credit">Customer account</option>
          </select>
        </div>

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button className="btn-primary" onClick={() => void submit()} disabled={submitting || refundLines.length === 0}>
            {submitting ? <Spinner size={16} /> : null}
            {submitting ? "Issuing…" : "Issue refund"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PaymentDialog({ sale, busy, onClose, onSubmit }: {
  sale: ZraInvoice;
  busy: boolean;
  onClose: () => void;
  onSubmit: (amount: number, method: PaymentMethod) => void;
}) {
  const due = Number(sale.balance_due ?? sale.tot_amt ?? 0);
  const [amount, setAmount] = useState(due.toFixed(2));
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    if (value > due + 0.005) {
      setError(`The amount cannot be more than the ${formatMoney(due)} still due.`);
      return;
    }
    onSubmit(Number(value.toFixed(2)), method);
  };

  return (
    <Modal open onClose={onClose} title="Record payment" size="sm">
      <div className="space-y-3">
        <div className="rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-600">
          Outstanding balance{" "}
          <span className="font-mono font-semibold text-ink-900">{formatMoney(due)}</span>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="payment-amount">
            Amount received
          </label>
          <input
            id="payment-amount"
            className="input"
            type="number"
            min={0}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <button
            type="button"
            className="btn-ghost mt-1 px-1 text-[11px]"
            onClick={() => setAmount(due.toFixed(2))}
          >
            Pay full balance
          </button>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="payment-method">
            Payment method
          </label>
          <select
            id="payment-method"
            className="input"
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="mobile_money">Mobile money</option>
          </select>
        </div>

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn-primary" onClick={submit} disabled={busy}>
            {busy ? <Spinner size={16} /> : null}
            {busy ? "Saving…" : "Record payment"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

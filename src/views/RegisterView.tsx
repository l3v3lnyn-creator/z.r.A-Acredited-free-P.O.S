import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { db } from "../lib/db";
import type { InvoiceLine, SalePayment, ZraInvoice, ZraProduct } from "../lib/types";
import { formatMoney, lineNet, genLocalId, vatLabel } from "../lib/money";
import { fiscaliseInvoice, mapFiscalResponse, getSaleDetails, buildZraReceiptUrl } from "../lib/zra";
import { requestPayment, pollPaymentStatus, confirmPayment, cancelPayment, getMmConfig, type MmProvider } from "../lib/mobileMoney";
import { getActiveStoreId } from "../lib/activeStore";
import { createSale, type PaymentMethod } from "../lib/repo/invoices";
import { createCustomer } from "../lib/repo/customers";
import { flushOutbox } from "../lib/sync/engine";
import { useProducts } from "../hooks/useProducts";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { useZraSettings } from "../hooks/useZraSettings";
import { useCustomers } from "../hooks/useCustomers";
import { useSync } from "../hooks/useSync";
import { useAuth } from "../hooks/useAuth";
import { useRolePermissions } from "../hooks/useRolePermissions";
import { hasPrivilege } from "../lib/permissions";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { useRegisterShortcuts } from "../hooks/useRegisterShortcuts";
import { useHeldCarts } from "../hooks/useHeldCarts";
import { holdCart, deleteHeldCart, heldCartTotal } from "../lib/repo/heldCarts";
import type { HeldCart, LocalCustomer } from "../lib/db";
import { Modal } from "../components/Modal";
import { BarcodeScannerModal } from "../components/BarcodeScannerModal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { handleImageError } from "../lib/images";
import { ReceiptModal, type ReceiptData, type TaxSummaryEntry } from "../components/ReceiptModal";
import { cartUnitPrice, cartDiscountPercent, computeTotals, type CartLine } from "../lib/cart";
import type { Toasts } from "../hooks/useToasts";

export function RegisterView({ toasts, cashierName }: { toasts: Toasts; cashierName: string }) {
  const { locationId } = useActiveLocation();
  const { products, loading, error, reload } = useProducts(locationId);
  const { settings: zraSettings, loading: zraSettingsLoading } = useZraSettings();
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>(() => {
    try {
      const saved = sessionStorage.getItem("pos-cart");
      return saved ? JSON.parse(saved) as CartLine[] : [];
    } catch { return []; }
  });
  const [dept, setDept] = useState("all");
  const [saleDiscount, setSaleDiscount] = useState<number>(() => {
    try {
      const saved = Number(sessionStorage.getItem("pos-sale-discount"));
      return Number.isFinite(saved) ? Math.min(100, Math.max(0, saved)) : 0;
    } catch { return 0; }
  });
  const [discountOpen, setDiscountOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const storeId = getActiveStoreId();
  const auth = useAuth();
  const { permissions } = useRolePermissions(storeId ?? "");
  const canDiscount = !permissions || (auth.user ? hasPrivilege(permissions, auth.user.role, "register", "discount") : true);
  const canPrice = !permissions || (auth.user ? hasPrivilege(permissions, auth.user.role, "register", "price") : true);
  const canEditLine = canDiscount || canPrice;
  const heldLocationId = locationId && locationId !== "all" ? locationId : null;
  const { held, reload: reloadHeld } = useHeldCarts(storeId, heldLocationId);
  const { customers, reload: reloadCustomers } = useCustomers(storeId);

  useEffect(() => {
    try { sessionStorage.setItem("pos-cart", JSON.stringify(cart)); } catch { /* ignore */ }
  }, [cart]);

  useEffect(() => {
    try { sessionStorage.setItem("pos-sale-discount", String(saleDiscount)); } catch { /* ignore */ }
  }, [saleDiscount]);

  const departments = useMemo(() => {
    const s = new Set<string>();
    products.forEach((p) => p.department && s.add(p.department));
    return ["all", ...Array.from(s).sort()];
  }, [products]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (dept !== "all" && p.department !== dept) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.plu.toLowerCase().includes(q) || (p.bar_code && p.bar_code.toLowerCase().includes(q));
    });
  }, [products, query, dept]);

  const totals = useMemo(() => computeTotals(cart, saleDiscount), [cart, saleDiscount]);
  const editingLine = editingLineId ? cart.find((l) => l.product.id === editingLineId) ?? null : null;

  const addToCart = (p: ZraProduct) => setCart((c) => {
    const i = c.findIndex((l) => l.product.id === p.id);
    if (i >= 0) { const next = [...c]; next[i] = { ...next[i], qty: next[i].qty + 1 }; return next; }
    return [...c, { product: p, qty: 1 }];
  });
  const setQty = (id: string, qty: number) => setCart((c) => qty <= 0 ? c.filter((l) => l.product.id !== id) : c.map((l) => l.product.id === id ? { ...l, qty } : l));
  const clearCart = () => { setCart([]); setSaleDiscount(0); };
  const holdCurrentSale = async () => {
    if (cart.length === 0) return;
    if (!storeId) { toasts.error("No active store"); return; }
    const itemCount = cart.reduce((sum, line) => sum + line.qty, 0);
    try {
      await holdCart(storeId, heldLocationId, cart, `${itemCount} item${itemCount === 1 ? "" : "s"}`);
      clearCart();
      await reloadHeld();
      toasts.success("Sale held");
    } catch {
      toasts.error("Could not hold the sale");
    }
  };

  const recallSale = async (sale: HeldCart) => {
    if (cart.length > 0 && !window.confirm("Replace the current sale with this held sale?")) return;
    setCart(sale.lines);
    await deleteHeldCart(sale.id);
    await reloadHeld();
    setHeldOpen(false);
    toasts.success("Sale recalled");
  };

  const removeHeld = async (id: string) => {
    await deleteHeldCart(id);
    await reloadHeld();
  };

  useRegisterShortcuts({
    enabled: !checkoutOpen && !receipt && !scanOpen && !helpOpen && !heldOpen,
    onPay: () => { if (cart.length > 0) setCheckoutOpen(true); },
    onRemoveFirst: () => setCart((c) => c.slice(1)),
    onHelp: () => setHelpOpen(true),
  });

  // A USB/Bluetooth scanner types the code anywhere on the page. Match it
  // against the PLU or barcode and add the product, just like the search box.
  const scanProduct = (raw: string) => {
    const term = raw.trim().toLowerCase();
    if (!term) return;
    const exact = products.find(
      (p) => p.plu.toLowerCase() === term || (p.bar_code && p.bar_code.toLowerCase() === term),
    );
    if (exact) {
      addToCart(exact);
      setQuery("");
      return;
    }
    toasts.error(`No product matches barcode ${raw.trim()}`);
  };
  useBarcodeScanner(scanProduct);

  const completeSale = async (
    paymentMethod: string,
    _tendered: number,
    mmRef?: { provider: MmProvider; msisdn: string; reference: string; manual: boolean },
    credit?: { customerId: string; customerName: string; deposit: number },
    payments?: SalePayment[],
  ) => {
    if (cart.length === 0) return;

    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store. Sign in again."); return; }

    const lines: InvoiceLine[] = cart.map((l) => {
      const unitPrice = cartUnitPrice(l, saleDiscount);
      return {
        plu: l.product.plu, qty: l.qty, description: l.product.name,
        unitPrice,
        lineTotal: Number(lineNet(unitPrice, l.qty).toFixed(2)),
        discountPercent: cartDiscountPercent(l, saleDiscount),
        recommendedRetail: Number(l.product.selling_incl.toFixed(2)),
        newQty: Math.max(0, l.product.stock_quantity - l.qty),
        productId: l.product.id,
        vatCat: l.product.vat_cat,
      };
    });

    const zraEnabled = zraSettings.enabled;
    const tpinVal = zraEnabled ? zraSettings.tpin : "";
    const branchId = zraEnabled ? zraSettings.branchId : "";
    const sandbox = zraEnabled && zraSettings.environment === "sandbox";
    // A split sale still needs one ZRA payment code; use the largest tender.
    const primaryMethod = payments && payments.length > 0
      ? payments.reduce((best, payment) => (payment.amount > best.amount ? payment : best)).method
      : paymentMethod;
    const paymentTypeCode = primaryMethod === "mobile_money" ? "06" : primaryMethod === "card" ? "05" : "01";
    const isMobileMoney = paymentMethod === "mobile_money" && !!mmRef;

    // ── Mobile money is online-only: confirmation needs the provider API.
    if (isMobileMoney && mmRef) {
      const localid = genLocalId();
      const { data: saleRows, error: insErr } = await supabase.rpc("record_sale", {
        p_invoice: {
          localid, tpin: tpinVal, user_name: cashierName, lines, refund: false, processed: false,
          sale_status: "payment_pending",
          kind: "NORMAL", sales_type: "N",
          tot_item_cnt: cart.reduce((s, l) => s + l.qty, 0),
          tot_taxbl_amt: Number(totals.taxable.toFixed(2)),
          tot_tax_amt: Number(totals.tax.toFixed(2)),
          tot_amt: Number(totals.gross.toFixed(2)),
          location_id: locationId && locationId !== "all" ? locationId : null,
          payment_status: "paid",
          balance_due: 0,
        },
        p_decrement_stock: false,
      });

      const inserted = Array.isArray(saleRows) ? saleRows[0] : saleRows;
      if (insErr || !inserted) { toasts.error(`Failed to record sale: ${insErr?.message ?? "unknown"}`); return; }
      const invoiceId = (inserted as { invoice_id: string }).invoice_id;
      let localRcptNo = (inserted as { rcpt_no: number | null }).rcpt_no ?? null;

      if (mmRef.manual) {
        toasts.info("Waiting for cashier to confirm manual payment…");
        const outcome = await waitForManualConfirmation(mmRef.reference);
        if (outcome !== "success") {
          await supabase.from("zra_invoices").update({ sale_status: "payment_pending" }).eq("id", invoiceId);
          setCheckoutOpen(false);
          if (outcome === "timeout") toasts.error("Payment not confirmed yet. Sale held for reconciliation.");
          else toasts.error("Payment cancelled. Sale held for reconciliation.");
          return;
        }
      } else {
        toasts.info("Waiting for customer to confirm on their phone…");
        const outcome = await waitForMmConfirmation(mmRef.reference);
        if (outcome !== "success") {
          await supabase.from("zra_invoices").update({ sale_status: "payment_pending" }).eq("id", invoiceId);
          setCheckoutOpen(false);
          if (outcome === "timeout") toasts.error("Payment not confirmed yet. Sale held for reconciliation.");
          else toasts.error("Payment failed. Sale held for reconciliation.");
          return;
        }
      }

      const { error: stockErr } = await supabase.rpc("apply_sale_stock", { p_invoice_id: invoiceId });
      if (stockErr) toasts.error(`Payment received, but stock update failed: ${stockErr.message}`);
      if (zraEnabled) {
        await supabase.from("zra_invoices").update({ sale_status: "pending" }).eq("id", invoiceId);
      } else {
        const { data: localSale } = await supabase
          .from("zra_invoices")
          .update({ sale_status: "not_required" })
          .eq("id", invoiceId)
          .select("rcpt_no")
          .maybeSingle();
        localRcptNo = (localSale as { rcpt_no?: number | null } | null)?.rcpt_no ?? localRcptNo;
      }

      let mapped: Partial<ZraInvoice> = {};
      let fiscalised = false;
      let fiscalOk = false;
      let fiscalError: string | undefined;

      if (zraEnabled) {
        const result = await fiscaliseInvoice({ localid, user: cashierName, lines, payment_type_code: paymentTypeCode });
        fiscalOk = result.ok;
        fiscalError = result.error;
        mapped = mapFiscalResponse(result.data);
        const fiscalStatus = result.ok ? (mapped.sale_status ?? "fiscalised") : "failed";
        fiscalised = fiscalStatus === "fiscalised";
        await supabase.from("zra_invoices").update({ ...mapped, sale_status: fiscalStatus }).eq("id", invoiceId);
      } else {
        await supabase.from("zra_invoices").update({ sale_status: "not_required" }).eq("id", invoiceId);
      }

      setCheckoutOpen(false);
      if (!zraEnabled) toasts.success("Sale completed. Receipt issued locally (ZRA compliance off).");
      else if (fiscalised) toasts.success("Sale completed and fiscalised with ZRA");
      else if (fiscalOk) toasts.info("Sale completed. ZRA fiscal receipt is still pending.");
      else toasts.error(`Sale recorded, ZRA pending: ${fiscalError ?? "unknown"}`);

      setReceipt({
        invoiceId,
        lines: cart.map((l) => ({
          description: l.product.name,
          qty: l.qty,
          unitPrice: cartUnitPrice(l, saleDiscount),
          lineTotal: Number(lineNet(cartUnitPrice(l, saleDiscount), l.qty).toFixed(2)),
          vat: l.product.vat_cat,
        })),
        subtotal: Number(totals.gross.toFixed(2)),
        taxable: Number(totals.taxable.toFixed(2)),
        tax: Number(totals.tax.toFixed(2)),
        total: Number(totals.gross.toFixed(2)),
        paymentMethod: payments && payments.length > 0 ? "split" : paymentMethod,
        tendered: 0,
        change: 0,
        payments,
        tpin: tpinVal,
        rcptNo: zraEnabled ? mapped.rcpt_no ?? null : localRcptNo,
        sdcId: mapped.sdc_id ?? null,
        mrcNo: mapped.mrc_no ?? null,
        intrlData: mapped.intrl_data ?? null,
        rcptSign: mapped.rcpt_sign ?? null,
        resultDt: mapped.result_dt ?? null,
        fiscalised,
        zraEnabled,
        createdAt: new Date().toISOString(),
        receiptUrl: mapped.receipt_url ?? (mapped.rcpt_sign && tpinVal && branchId ? buildZraReceiptUrl(tpinVal, branchId, mapped.rcpt_sign, sandbox) : null),
        serialNumber: mapped.serial_number ?? null,
        salesTaxSummary: Array.isArray(mapped.sales_tax_summary) ? (mapped.sales_tax_summary as TaxSummaryEntry[]) : null,
        saleNumber: mapped.sale_number ?? null,
        cashierName,
      });

      clearCart();
      reload();
      if (zraEnabled && fiscalOk) fetchSaleDetailsForReceipt(invoiceId, tpinVal, branchId, sandbox);
      return;
    }

    // ── Local-first path: cash, card and credit never wait for the network.
    const result = await createSale({
      storeId,
      cashierName,
      lines: cart.map((l) => ({
        productId: l.product.id,
        plu: l.product.plu,
        name: l.product.name,
        qty: l.qty,
        unitPrice: cartUnitPrice(l, saleDiscount),
        vatCat: l.product.vat_cat,
        lineTotal: lineNet(cartUnitPrice(l, saleDiscount), l.qty),
        discountPercent: cartDiscountPercent(l, saleDiscount),
        recommendedRetail: Number(l.product.selling_incl.toFixed(2)),
      })),
      totals,
      paymentMethod: (payments && payments.length > 0
        ? primaryMethod
        : paymentMethod === "credit" ? "credit" : paymentMethod === "card" ? "card" : "cash") as PaymentMethod,
      tendered: _tendered,
      payments,
      zraEnabled,
      locationId: locationId && locationId !== "all" ? locationId : null,
      customerId: credit?.customerId ?? null,
      customerName: credit?.customerName ?? undefined,
      deposit: credit?.deposit ?? 0,
    });

    let mapped: Partial<ZraInvoice> = {};
    let fiscalOk = false;
    let fiscalised = false;
    let fiscalError: string | undefined;
    let synced = false;

    if (!result.offline) {
      // Never let the network hold the cashier hostage: the sale is already
      // stored locally, so give the push a short window and let the background
      // sync engine finish (and fiscalise) afterwards.
      try {
        await Promise.race([
          flushOutbox(storeId),
          new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
        ]);
      } catch {
        /* the engine retries in the background */
      }
      const row = await db.invoices.get(result.invoice.id);
      synced = row?.sync_state === "synced";

      if (zraEnabled && synced) {
        const fiscal = await fiscaliseInvoice({
          localid: result.invoice.localid,
          user: cashierName,
          lines,
          payment_type_code: paymentTypeCode,
        });
        fiscalOk = fiscal.ok;
        fiscalError = fiscal.error;
        mapped = mapFiscalResponse(fiscal.data);
        const saleStatus = fiscal.ok ? (mapped.sale_status ?? "fiscalised") : "pending";
        fiscalised = saleStatus === "fiscalised";

        if (fiscal.ok) {
          await supabase.from("zra_invoices").update({ ...mapped, sale_status: saleStatus }).eq("id", result.invoice.id);
          await db.invoices.update(result.invoice.id, { ...mapped, sale_status: saleStatus } as never);
        }
      }
    }

    const reorderAlerts: string[] = [];
    for (const l of cart) {
      const newQty = Math.max(0, l.product.stock_quantity - l.qty);
      const reorderPoint = Number(l.product.reorder_point) || 0;
      if (reorderPoint > 0 && newQty <= reorderPoint) {
        reorderAlerts.push(`${l.product.name} is now at ${newQty.toFixed(0)} (reorder at ${reorderPoint})`);
      }
    }

    setCheckoutOpen(false);

    if (result.offline || !synced) {
      toasts.success(
        paymentMethod === "credit" && result.balanceDue > 0
          ? `Credit sale saved on this device — ${formatMoney(result.balanceDue)} due from ${credit?.customerName ?? "customer"}. It will sync automatically.`
          : `Sale saved on this device — receipt ${result.localReceiptNo}. It will sync automatically.`,
      );
    } else if (paymentMethod === "credit") {
      toasts.success(
        result.balanceDue > 0
          ? `Credit sale saved. ${formatMoney(result.balanceDue)} due from ${credit?.customerName ?? "customer"}.`
          : "Sale completed and settled in full.",
      );
    } else if (!zraEnabled) {
      toasts.success("Sale completed. Receipt issued locally (ZRA compliance off).");
    } else if (fiscalised) {
      toasts.success("Sale completed and fiscalised with ZRA");
    } else if (fiscalOk) {
      toasts.info("Sale completed. ZRA fiscal receipt is still pending.");
    } else {
      toasts.error(`Sale recorded, ZRA pending: ${fiscalError ?? "will retry automatically"}`);
    }

    if (reorderAlerts.length > 0) {
      const summary = reorderAlerts.length === 1
        ? reorderAlerts[0]
        : `${reorderAlerts.length} items need reordering: ${reorderAlerts.join("; ")}`;
      toasts.info(`Reorder alert — ${summary}`);
    }

    setReceipt({
      invoiceId: result.invoice.id,
      lines: cart.map((l) => ({
        description: l.product.name,
        qty: l.qty,
        unitPrice: cartUnitPrice(l, saleDiscount),
        lineTotal: Number(lineNet(cartUnitPrice(l, saleDiscount), l.qty).toFixed(2)),
        vat: l.product.vat_cat,
      })),
      subtotal: Number(totals.gross.toFixed(2)),
      taxable: Number(totals.taxable.toFixed(2)),
      tax: Number(totals.tax.toFixed(2)),
      total: Number(totals.gross.toFixed(2)),
      paymentMethod: payments && payments.length > 0 ? "split" : paymentMethod,
      tendered: paymentMethod === "cash" ? _tendered : 0,
      change: paymentMethod === "cash" ? Math.max(0, _tendered - totals.gross) : 0,
      payments,
      tpin: tpinVal,
      rcptNo: zraEnabled ? mapped.rcpt_no ?? null : null,
      localReceiptNo: zraEnabled ? null : result.localReceiptNo,
      sdcId: mapped.sdc_id ?? null,
      mrcNo: mapped.mrc_no ?? null,
      intrlData: mapped.intrl_data ?? null,
      rcptSign: mapped.rcpt_sign ?? null,
      resultDt: mapped.result_dt ?? null,
      fiscalised,
      zraEnabled,
      createdAt: new Date().toISOString(),
      receiptUrl: mapped.receipt_url ?? (mapped.rcpt_sign && tpinVal && branchId ? buildZraReceiptUrl(tpinVal, branchId, mapped.rcpt_sign, sandbox) : null),
      serialNumber: mapped.serial_number ?? null,
      salesTaxSummary: Array.isArray(mapped.sales_tax_summary) ? (mapped.sales_tax_summary as TaxSummaryEntry[]) : null,
      saleNumber: mapped.sale_number ?? null,
      cashierName,
      customerName: credit?.customerName ?? undefined,
      balanceDue: result.balanceDue,
      syncPending: !synced,
    });

    clearCart();
    reload();

    if (zraEnabled && fiscalOk) {
      fetchSaleDetailsForReceipt(result.invoice.id, tpinVal, branchId, sandbox);
    }
  };

  const fetchSaleDetailsForReceipt = async (invoiceId: string, tpin: string, branchId: string, sandbox: boolean) => {
    const details = await getSaleDetails(invoiceId);
    if (!details.ok) return;

    let receiptUrl = details.receipt_url ?? null;
    if (!receiptUrl && details.receipt_signature && tpin && branchId) {
      receiptUrl = buildZraReceiptUrl(tpin, branchId, details.receipt_signature, sandbox);
    }

    setReceipt((prev) => prev ? {
      ...prev,
      receiptUrl,
      serialNumber: details.serial_number ?? null,
      salesTaxSummary: Array.isArray(details.sales_tax_summary) ? (details.sales_tax_summary as TaxSummaryEntry[]) : null,
      saleNumber: details.sale_number ?? null,
    } : prev);
  };

  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;
  if (error) return <EmptyState title="Could not load products" description={error} action={<button className="btn-primary" onClick={reload}>Retry</button>} />;

  return (
    <div className="flex h-full flex-col overflow-hidden md:flex-row">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="page-toolbar gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
            <input
              className="input pl-9"
              placeholder="Search name, PLU or barcode…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const term = query.trim().toLowerCase();
                if (!term) return;
                const exact = products.find((p) =>
                  p.plu.toLowerCase() === term || (p.bar_code && p.bar_code.toLowerCase() === term),
                );
                if (exact) {
                  addToCart(exact);
                  setQuery("");
                }
              }}
              autoFocus
            />
          </div>
          <select className="input min-w-[132px] max-w-[160px] flex-shrink-0 sm:max-w-[180px]" value={dept} onChange={(e) => setDept(e.target.value)}>
            {departments.map((d) => <option key={d} value={d}>{d === "all" ? "All departments" : d}</option>)}
          </select>
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            aria-label="Scan with camera"
            title="Scan with camera"
            className="btn-outline w-10 flex-shrink-0 px-0"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="btn-outline w-10 flex-shrink-0 px-0 font-display text-sm font-bold"
          >
            ?
          </button>
          <button
            type="button"
            onClick={() => setHeldOpen(true)}
            aria-label={held.length > 0 ? `Held sales (${held.length})` : "Held sales"}
            title="Held sales"
            className="btn-outline flex-shrink-0 whitespace-nowrap px-2.5 text-xs"
          >
            Held{held.length > 0 ? ` (${held.length})` : ""}
          </button>
          {!zraSettingsLoading && !zraSettings.enabled && (
            <p
              className="flex h-10 flex-shrink-0 items-center gap-1.5 self-center whitespace-nowrap rounded-xl border border-ink-200 bg-ink-50 px-3 text-[11px] font-medium text-ink-500"
              title="ZRA compliance is off. Receipts are recorded locally and are not submitted to ZRA."
              aria-label="ZRA compliance is off. Receipts are recorded locally and are not submitted to ZRA."
            >
              <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-ink-400" aria-hidden="true" />
              <span className="sm:hidden">ZRA off</span>
              <span className="hidden sm:inline">ZRA off · receipts stay local</span>
            </p>
          )}
        </div>
        {!zraSettingsLoading && zraSettings.enabled && !zraSettings.ready && (
          <div className="mx-3 mb-2 mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
            <span className="font-semibold">ZRA is enabled but not configured.</span> Sales will be recorded, but fiscalisation will fail until the TPIN and provider key are added in Settings.
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {filtered.length === 0 ? (
            <EmptyState title="No products match" description={query ? "Try a different search term." : "Add products in the Products tab."} />
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filtered.map((p) => {
                const out = p.stock_quantity <= 0;
                return (
                <button key={p.id} onClick={() => addToCart(p)}
                  className={`card group flex flex-col gap-2 p-2.5 text-left transition hover:-translate-y-0.5 hover:shadow-card-xl sm:p-3 ${out ? "border-amber-300 bg-amber-50/60 ring-1 ring-inset ring-amber-200" : ""}`}>
                  <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-ink-50 ring-1 ring-inset ring-ink-200/60">
                    {p.image_url ? <img src={p.image_url} alt={p.name} onError={handleImageError} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" /> : <div className="flex h-full w-full items-center justify-center text-ink-300"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></svg></div>}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink-900 sm:text-sm">{p.name}</p>
                    <p className={`text-[10px] sm:text-xs ${out ? "text-amber-700" : "text-ink-400"}`}>PLU {p.plu} · {p.stock_quantity.toFixed(0)} in stock</p>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-brand-700 sm:text-sm">{formatMoney(p.selling_incl)}</span>
                    {out ? <span className="chip bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-300">Out</span> : <span className="chip bg-brand-100 text-brand-700 opacity-0 transition group-hover:opacity-100">Add</span>}
                  </div>
                </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <aside className="flex max-h-[45vh] flex-col border-t border-ink-200/70 bg-white md:max-h-none md:w-[360px] md:border-l md:border-t-0">
        <div className="flex flex-shrink-0 items-center justify-between border-b border-ink-200/70 px-4 py-3">
          <h2 className="font-display text-sm font-bold text-ink-900">Current sale<span className="ml-2 font-sans text-xs font-medium text-ink-400">({cart.length})</span></h2>
          {cart.length > 0 && (
            <div className="flex items-center gap-1">
              <button className="btn-ghost text-xs" onClick={() => void holdCurrentSale()}>Hold sale</button>
              <button className="btn-ghost text-xs text-rose-600" onClick={clearCart}>Clear</button>
            </div>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          {cart.length === 0 ? (
            <EmptyState title="Cart is empty" description="Tap a product to add it." icon={<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>} />
          ) : (
            <ul className="divide-y divide-ink-100">
              {cart.map((l) => (
                <li key={l.product.id} className="flex items-center gap-2 px-3 py-2.5 sm:px-4 sm:py-3">
                  <div className="h-11 w-11 flex-shrink-0 overflow-hidden rounded-lg bg-ink-50 ring-1 ring-inset ring-ink-200/60">
                    {l.product.image_url ? <img src={l.product.image_url} alt={l.product.name} onError={handleImageError} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-ink-300"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></svg></div>}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <p className="truncate text-sm font-medium text-ink-900">{l.product.name}</p>
                      {canEditLine && (
                        <button
                          type="button"
                          onClick={() => setEditingLineId(l.product.id)}
                          aria-label={`Edit price or discount for ${l.product.name}`}
                          title="Edit price or discount"
                          className="flex-shrink-0 rounded px-1 py-0.5 text-[10px] font-semibold text-brand-700 hover:bg-brand-50"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-none text-ink-400">
                      <span className="flex-shrink-0 tabular-nums">{formatMoney(cartUnitPrice(l, saleDiscount))}</span>
                      {cartUnitPrice(l, saleDiscount) !== Number(l.product.selling_incl.toFixed(2)) && (
                        <span className="flex-shrink-0 tabular-nums line-through">{formatMoney(l.product.selling_incl)}</span>
                      )}
                      <span className="h-0.5 w-0.5 flex-shrink-0 rounded-full bg-ink-300" />
                      <span className="truncate">{vatLabel(l.product.vat_cat)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-ink-200">
                    <button onClick={() => setQty(l.product.id, l.qty - 1)} className="px-2 py-1 text-ink-500 hover:bg-ink-100 rounded-l-lg" aria-label={`Decrease ${l.product.name}`}>−</button>
                    <input
                      type="number"
                      min={1}
                      value={l.qty}
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10);
                        setQty(l.product.id, Number.isFinite(n) && n > 0 ? n : 1);
                      }}
                      onFocus={(e) => e.target.select()}
                      className="w-10 border-0 bg-transparent p-0 text-center text-sm font-semibold text-ink-900 outline-none focus:ring-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      aria-label={`Quantity for ${l.product.name}`}
                    />
                    <button onClick={() => setQty(l.product.id, l.qty + 1)} className="px-2 py-1 text-ink-500 hover:bg-ink-100 rounded-r-lg" aria-label={`Increase ${l.product.name}`}>+</button>
                  </div>
                  <div className="w-16 text-right text-sm font-semibold text-ink-900 sm:w-20">{formatMoney(lineNet(cartUnitPrice(l, saleDiscount), l.qty))}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex-shrink-0 border-t border-ink-200/70 bg-[#fbf9f4] p-3 sm:p-4">
          <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-500">Subtotal (incl. VAT)</span><span className="text-xs font-medium text-ink-700">{formatMoney(totals.listGross)}</span></div>
          {totals.savings > 0 && (
            <div className="flex items-center justify-between py-0.5"><span className="text-xs text-emerald-600">Discount</span><span className="text-xs font-medium text-emerald-700">− {formatMoney(totals.savings)}</span></div>
          )}
          {canDiscount && cart.length > 0 && (
            <div className="flex items-center justify-between py-0.5">
              <button
                type="button"
                onClick={() => setDiscountOpen(true)}
                className="text-xs font-medium text-brand-700 underline decoration-dotted underline-offset-2 hover:text-brand-800"
              >
                {saleDiscount > 0 ? `Sale discount ${saleDiscount}%` : "Add sale discount"}
              </button>
              {saleDiscount > 0 && (
                <button type="button" onClick={() => setSaleDiscount(0)} className="text-[11px] text-ink-400 hover:text-rose-600">
                  Remove
                </button>
              )}
            </div>
          )}
          <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-400">Taxable</span><span className="text-xs text-ink-500">{formatMoney(totals.taxable)}</span></div>
          <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-400">VAT</span><span className="text-xs text-ink-500">{formatMoney(totals.tax)}</span></div>
          <div className="my-2 border-t border-dashed border-ink-200 sm:my-3" />
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink-700">Total</span>
            <span className="font-display text-xl font-bold tracking-[-0.03em] text-ink-900">{formatMoney(totals.gross)}</span>
          </div>
          <button className="btn-primary mt-3 w-full py-3 text-base sm:mt-4" disabled={cart.length === 0} onClick={() => setCheckoutOpen(true)}>
            Charge {formatMoney(totals.gross)}
          </button>
        </div>
      </aside>

      <CheckoutModal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        total={totals.gross}
        onComplete={completeSale}
        customers={customers}
        storeId={storeId}
        onCustomerCreated={reloadCustomers}
      />
      {editingLine && (
        <LineEditor
          line={editingLine}
          canPrice={canPrice}
          canDiscount={canDiscount}
          saleDiscount={saleDiscount}
          onClose={() => setEditingLineId(null)}
          onSave={(next) => {
            const id = editingLine.product.id;
            setCart((c) => c.map((l) => (l.product.id === id ? { ...l, ...next } : l)));
            setEditingLineId(null);
          }}
        />
      )}
      <BarcodeScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onDetect={scanProduct} />
      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts" size="sm">
        <ul className="space-y-2 text-sm">
          {[
            ["F2", "Open payment"],
            ["F8", "Remove the first cart line"],
            ["F4", "Complete a cash sale from the payment screen"],
            ["?", "Show this sheet"],
            ["Esc", "Close the current dialog"],
          ].map(([key, description]) => (
            <li key={key} className="flex items-center justify-between gap-4 rounded-xl border border-ink-200/70 bg-white px-3 py-2">
              <span className="text-ink-700">{description}</span>
              <kbd className="rounded-md border border-ink-200 bg-ink-50 px-2 py-0.5 font-mono text-xs font-semibold text-ink-800">{key}</kbd>
            </li>
          ))}
        </ul>
      </Modal>
      <Modal open={heldOpen} onClose={() => setHeldOpen(false)} title="Held sales" size="sm">
        {held.length === 0 ? (
          <p className="text-sm text-ink-500">No held sales</p>
        ) : (
          <ul className="space-y-2">
            {held.map((sale) => (
              <li key={sale.id} className="flex items-center justify-between gap-3 rounded-xl border border-ink-200/70 bg-white px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-900">{sale.label}</p>
                  <p className="text-xs tabular-nums text-ink-400">
                    {new Date(sale.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {formatMoney(heldCartTotal(sale))}
                  </p>
                </div>
                <div className="flex flex-shrink-0 gap-1">
                  <button className="btn-primary text-xs" onClick={() => void recallSale(sale)}>Recall</button>
                  <button className="btn-ghost text-xs text-rose-600" onClick={() => void removeHeld(sale.id)}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
      {discountOpen && (
        <SaleDiscountDialog
          initial={saleDiscount}
          onClose={() => setDiscountOpen(false)}
          onApply={(value) => { setSaleDiscount(value); setDiscountOpen(false); }}
        />
      )}
      {receipt && <ReceiptModal data={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

function SaleDiscountDialog({
  initial, onClose, onApply,
}: {
  initial: number;
  onClose: () => void;
  onApply: (value: number) => void;
}) {
  const [value, setValue] = useState(initial > 0 ? String(initial) : "");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setError("Enter a discount between 0 and 100%.");
      return;
    }
    onApply(Number(parsed.toFixed(2)));
  };

  return (
    <Modal open onClose={onClose} title="Sale discount" size="sm">
      <div className="space-y-3">
        <p className="text-xs text-ink-500">Applied to every item in the cart, on top of any line discount.</p>
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="sale-discount">
            Discount %
          </label>
          <input
            id="sale-discount"
            className="input"
            type="number"
            min={0}
            max={100}
            step="0.01"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[5, 10, 15, 20, 25].map((p) => (
            <button key={p} type="button" className="chip border border-ink-200 bg-white text-ink-700 hover:bg-ink-50" onClick={() => setValue(String(p))}>
              {p}%
            </button>
          ))}
        </div>
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <button type="button" className="btn-ghost text-xs text-rose-600" onClick={() => onApply(0)}>
            Remove discount
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
            <button type="button" className="btn-primary" onClick={submit}>Apply</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

async function getTpin(): Promise<string | null> {
  const { data } = await supabase.from("zra_public_config").select("tpin").order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as { tpin?: string } | null)?.tpin ?? null;
}

type PaymentWaitOutcome = "success" | "failed" | "timeout";

async function waitForMmConfirmation(reference: string): Promise<PaymentWaitOutcome> {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const status = await pollPaymentStatus(reference);
    if (!status) continue;
    if (status.status === "success") return "success";
    if (status.status === "failed" || status.status === "cancelled" || status.status === "timedout") return "failed";
  }
  return "timeout";
}

async function waitForManualConfirmation(reference: string): Promise<PaymentWaitOutcome> {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const status = await pollPaymentStatus(reference);
    if (!status) continue;
    if (status.status === "success") return "success";
    if (status.status === "cancelled" || status.status === "failed" || status.status === "timedout") return "failed";
  }
  return "timeout";
}

type CheckoutState = "form" | "saving" | "pushing" | "waiting" | "done";

function CheckoutModal({
  open, onClose, total, onComplete, customers, storeId, onCustomerCreated,
}: {
  open: boolean; onClose: () => void; total: number;
  onComplete: (method: string, tendered: number, mmRef?: { provider: MmProvider; msisdn: string; reference: string; manual: boolean }, credit?: { customerId: string; customerName: string; deposit: number }, payments?: SalePayment[]) => Promise<void>;
  customers: LocalCustomer[];
  storeId: string | null;
  onCustomerCreated: () => void | Promise<void>;
}) {
  const [method, setMethod] = useState("cash");
  const [tendered, setTendered] = useState("");
  const [provider, setProvider] = useState<MmProvider>("mtn");
  const [msisdn, setMsisdn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<CheckoutState>("form");
  const [manualMode, setManualMode] = useState<boolean | null>(null);
  const [businessMsisdn, setBusinessMsisdn] = useState<string | null>(null);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [split, setSplit] = useState(false);
  const [splitCash, setSplitCash] = useState("");
  const [splitCard, setSplitCard] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [deposit, setDeposit] = useState("0");
  const [newCustomer, setNewCustomer] = useState("");
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const submittingRef = useRef(false);

  useLayoutEffect(() => {
    if (open) {
      setMethod("cash"); setTendered(total.toFixed(2)); setMsisdn(""); setError(null); setState("form");
      setManualMode(null); setBusinessMsisdn(null); setPendingRef(null);
      setSplit(false); setSplitCash(""); setSplitCard("");
      setCustomerId(""); setDeposit("0"); setNewCustomer(""); setCreatingCustomer(false);
      submittingRef.current = false;
      getMmConfig().then((cfg) => {
        if (cfg) setManualMode(cfg.manual_mode);
      }).catch(() => setManualMode(true));
    }
  }, [open, total]);

  const change = (() => {
    const t = parseFloat(tendered) || 0;
    return t > total ? t - total : 0;
  })();

  const cashNotes = useMemo(() => {
    const notes = [20, 50, 100, 200, 500].filter((n) => n >= total);
    return Array.from(new Set([total, ...notes].map((n) => Number(n.toFixed(2)))));
  }, [total]);

  const splitCashValue = parseFloat(splitCash) || 0;
  const splitCardValue = parseFloat(splitCard) || 0;
  const splitPaid = Number((splitCashValue + splitCardValue).toFixed(2));
  const splitRemaining = Math.max(0, Number((total - splitPaid).toFixed(2)));
  const splitCovered = splitPaid + 0.005 >= total;

  const addCustomer = async () => {
    if (!storeId || !newCustomer.trim()) return;
    setCreatingCustomer(true);
    setError(null);
    try {
      const created = await createCustomer(storeId, { name: newCustomer.trim() });
      await onCustomerCreated();
      setCustomerId(created.id);
      setNewCustomer("");
    } catch {
      setError("Could not add the customer.");
    } finally {
      setCreatingCustomer(false);
    }
  };

  const submit = async () => {
    if (split) {
      if (!splitCovered) { setError("Payments do not cover the total"); return; }
      setError(null);
      setState("saving");
      try {
        const payments: SalePayment[] = [];
        if (splitCashValue > 0) payments.push({ method: "cash", amount: Number(splitCashValue.toFixed(2)) });
        if (splitCardValue > 0) payments.push({ method: "card", amount: Number(splitCardValue.toFixed(2)) });
        await onComplete("split", splitCashValue, undefined, undefined, payments);
        setState("form");
      } catch (err) {
        setState("form");
        setError(err instanceof Error ? err.message : "Could not complete the sale");
      }
      return;
    }

    if (method === "credit") {
      const customer = customers.find((c) => c.id === customerId);
      if (!customer) { setError("Choose a customer for the credit sale."); return; }
      const depositValue = Math.max(0, Math.min(total, parseFloat(deposit) || 0));
      setError(null);
      setState("saving");
      try {
        await onComplete("credit", 0, undefined, { customerId: customer.id, customerName: customer.name, deposit: depositValue });
        setState("form");
      } catch (err) {
        setState("form");
        setError(err instanceof Error ? err.message : "Could not complete the sale");
      }
      return;
    }

    if (method === "mobile_money") {
      if (!msisdn.trim()) { setError("Enter the customer's phone number"); return; }
      setError(null);
      setState("pushing");
      try {
        const reference = crypto.randomUUID();
        const result = await requestPayment({ provider, msisdn, amount: total, reference });
        if (!result.ok) {
          setState("form");
          setError(result.error ?? "Failed to send payment request");
          return;
        }
        if (result.manual) {
          setBusinessMsisdn(result.business_msisdn ?? null);
          setPendingRef(result.reference ?? reference);
        }
        setState("waiting");
        await onComplete("mobile_money", total, { provider, msisdn, reference: result.reference ?? reference, manual: result.manual ?? false });
      } catch (err) {
        setState("form");
        setError(err instanceof Error ? err.message : "Could not complete the sale");
      }
      return;
    }

    setError(null);
    setState("saving");
    try {
      await onComplete(method, parseFloat(tendered) || total);
      setState("form");
    } catch (err) {
      setState("form");
      setError(err instanceof Error ? err.message : "Could not complete the sale");
    }
  };

  const handleManualConfirm = async () => {
    if (!pendingRef) return;
    const res = await confirmPayment(pendingRef);
    if (!res.ok) setError(res.error ?? "Failed to confirm payment");
  };

  const handleManualCancel = async () => {
    if (!pendingRef) return;
    await cancelPayment(pendingRef);
    onClose();
  };

  const isBusy = state === "pushing" || state === "waiting" || state === "saving";
  const cashDisabled = !split && method === "cash" && (parseFloat(tendered) || 0) < total;
  const mmDisabled = !split && method === "mobile_money" && !msisdn.trim();
  const creditDisabled = !split && method === "credit" && !customerId;
  const splitDisabled = split && !splitCovered;

  useLayoutEffect(() => {
    if (!open || state !== "form") return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "F4") return;
      if (isBusy || cashDisabled || mmDisabled || creditDisabled || splitDisabled) return;
      event.preventDefault();
      if (submittingRef.current) return;
      submittingRef.current = true;
      void submit().finally(() => { submittingRef.current = false; });
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, state, isBusy, cashDisabled, mmDisabled, creditDisabled, splitDisabled, submit]);

  return (
    <Modal open={open} onClose={() => !isBusy && onClose()} title="Complete sale" size="sm">
      {state === "waiting" ? (
        <WaitingScreen
          provider={provider}
          msisdn={msisdn}
          total={total}
          manual={manualMode ?? false}
          businessMsisdn={businessMsisdn}
          onConfirm={handleManualConfirm}
          onCancel={handleManualCancel}
        />
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg bg-ink-50 p-3">
            <p className="text-xs text-ink-500">Amount due</p>
            <p className="text-2xl font-bold text-ink-900">{formatMoney(total)}</p>
          </div>

          {!split && (
            <>
              <div>
                <span className="label">Payment method</span>
                <div className="grid grid-cols-4 gap-2">
                  {(["cash", "card", "mobile_money", "credit"] as const).map((m) => (
                    <button key={m} onClick={() => setMethod(m)} className={`btn ${method === m ? "bg-brand-600 text-white" : "bg-white border border-ink-200 text-ink-700"}`}>
                      {m === "mobile_money" ? "Mobile" : m === "credit" ? "Credit" : m[0].toUpperCase() + m.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              {method === "cash" && (
                <div>
                  <span className="label">Amount tendered</span>
                  <input aria-label="Amount tendered" className="input" type="number" step="0.01" value={tendered} onChange={(e) => setTendered(e.target.value)} />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {cashNotes.map((n) => (
                      <button key={n} onClick={() => setTendered(n.toFixed(2))} className="chip border border-ink-200 bg-white text-ink-700 hover:bg-ink-50">{formatMoney(n)}</button>
                    ))}
                  </div>
                  <p className="mt-2 text-sm text-ink-600">Change due: <span className="font-semibold text-brand-700">{formatMoney(change)}</span></p>
                </div>
              )}

              {method === "credit" && (
                <div className="space-y-3">
                  <div>
                    <span className="label">Customer account</span>
                    <select aria-label="Customer account" className="input" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                      <option value="">Select a customer…</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}{Number(c.balance ?? 0) > 0 ? ` · owes ${formatMoney(Number(c.balance))}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <span className="label">Deposit now (optional)</span>
                    <input aria-label="Deposit now" className="input" type="number" min={0} max={total} step="0.01" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
                    <p className="mt-1 text-xs text-ink-400">The balance goes on the customer's account.</p>
                  </div>
                  <div className="rounded-lg border border-ink-200 p-2.5">
                    <span className="label">New customer</span>
                    <div className="flex gap-2">
                      <input aria-label="New customer name" className="input" value={newCustomer} onChange={(e) => setNewCustomer(e.target.value)} placeholder="Customer name" />
                      <button type="button" className="btn-outline flex-shrink-0 text-xs" onClick={() => void addCustomer()} disabled={creatingCustomer || !newCustomer.trim()}>
                        {creatingCustomer ? "Adding…" : "Add"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {method === "mobile_money" && (
                <div className="space-y-3">
                  <div>
                    <span className="label">Network provider</span>
                    <div className="grid grid-cols-3 gap-2">
                      {([["mtn", "MTN"], ["airtel", "Airtel"], ["zamtel", "Zamtel"]] as const).map(([p, label]) => (
                        <button key={p} onClick={() => setProvider(p)} className={`btn ${provider === p ? "bg-brand-600 text-white" : "bg-white border border-ink-200 text-ink-700"}`}>{label}</button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="label">Customer phone number</span>
                    <input className="input" placeholder="e.g. 0971234567" value={msisdn} onChange={(e) => setMsisdn(e.target.value)} inputMode="tel" />
                    <p className="mt-1 text-xs text-ink-400">
                      {manualMode
                        ? "The customer will send money to your business number. You confirm when it arrives."
                        : "A USSD prompt will be sent to this number for the customer to approve."}
                    </p>
                  </div>
                  {error && <p className="text-sm text-rose-600">{error}</p>}
                </div>
              )}
            </>
          )}

          {split && (
            <div className="space-y-3">
              <div>
                <span className="label">Cash amount</span>
                <input aria-label="Cash amount" className="input" type="number" step="0.01" inputMode="decimal" value={splitCash} onChange={(e) => setSplitCash(e.target.value)} />
              </div>
              <div>
                <span className="label">Card amount</span>
                <input aria-label="Card amount" className="input" type="number" step="0.01" inputMode="decimal" value={splitCard} onChange={(e) => setSplitCard(e.target.value)} />
              </div>
              <p className="text-sm text-ink-600">
                Remaining: <span className={`font-semibold ${splitCovered ? "text-brand-700" : "text-rose-600"}`}>{formatMoney(splitRemaining)}</span>
              </p>
            </div>
          )}

          <button type="button" onClick={() => setSplit((s) => !s)} className="btn-outline w-full text-xs">
            {split ? "Single payment" : "Split payment"}
          </button>

          {!split && method !== "mobile_money" && error && <p className="text-sm text-rose-600">{error}</p>}
          {split && error && <p className="text-sm text-rose-600">{error}</p>}

          <button className="btn-primary w-full py-3 text-base" disabled={isBusy || cashDisabled || mmDisabled || creditDisabled || splitDisabled} onClick={submit}>
            {state === "saving" ? <><Spinner size={18} /> Saving sale…</> : state === "pushing" ? <><Spinner size={18} /> Sending request…</> : !split && method === "mobile_money" ? (manualMode ? "Request payment" : "Send USSD & charge") : "Confirm & fiscalise"}
          </button>
        </div>
      )}
    </Modal>
  );
}

function WaitingScreen({
  provider, msisdn, total, manual, businessMsisdn, onConfirm, onCancel,
}: {
  provider: MmProvider; msisdn: string; total: number; manual: boolean;
  businessMsisdn: string | null;
  onConfirm: () => void; onCancel: () => void;
}) {
  const providerLabel = provider === "mtn" ? "MTN MoMo" : provider === "airtel" ? "Airtel Money" : "Zamtel Kwacha";
  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center">
      <div className="relative flex h-16 w-16 items-center justify-center">
        <div className="absolute inset-0 animate-spin rounded-full border-4 border-brand-100 border-t-brand-500" />
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand-600"><path d="M12 18h.01M8 6h4a2 2 0 1 1 0 4H8m0 0 2 12M8 6 7 18" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </div>
      <div>
        <p className="text-base font-semibold text-ink-900">
          {manual ? "Waiting for your confirmation" : "Waiting for confirmation"}
        </p>
        {manual ? (
          <>
            <p className="mt-2 text-sm text-ink-600">
              Ask the customer to send <span className="font-semibold text-ink-900">{formatMoney(total)}</span> to:
            </p>
            {businessMsisdn ? (
              <div className="mt-2 rounded-lg bg-brand-50 px-4 py-2">
                <p className="text-lg font-bold text-brand-700">{businessMsisdn}</p>
                <p className="text-xs text-ink-500">{providerLabel} business number</p>
              </div>
            ) : (
              <p className="mt-2 text-sm text-rose-600">No business number set. Add one in Settings.</p>
            )}
            <p className="mt-3 text-xs text-ink-400">Customer: {msisdn}</p>
            <p className="mt-2 text-xs text-ink-500">Once you receive the money on your phone, tap "Confirm received".</p>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-ink-500">
              {providerLabel} USSD prompt sent to <span className="font-medium text-ink-700">{msisdn}</span>
            </p>
            <p className="mt-1 text-sm text-ink-500">Amount: {formatMoney(total)}</p>
            <p className="mt-3 text-xs text-ink-400">Ask the customer to enter their PIN on their phone to confirm the payment.</p>
          </>
        )}
      </div>
      {manual ? (
        <div className="flex w-full gap-2">
          <button onClick={onCancel} className="btn flex-1 border border-ink-200 bg-white py-2.5 text-sm font-medium text-ink-600 hover:bg-ink-50">
            Cancel
          </button>
          <button onClick={onConfirm} className="btn-primary flex-1 py-2.5 text-sm font-semibold">
            Confirm received
          </button>
        </div>
      ) : (
        <button onClick={onCancel} className="btn w-full border border-ink-200 bg-white py-2.5 text-sm font-medium text-ink-600 hover:bg-ink-50">
          Cancel payment
        </button>
      )}
    </div>
  );
}

function LineEditor({
  line, canPrice, canDiscount, saleDiscount, onClose, onSave,
}: {
  line: CartLine;
  canPrice: boolean;
  canDiscount: boolean;
  saleDiscount: number;
  onClose: () => void;
  onSave: (next: { price?: number; discountPercent?: number }) => void;
}) {
  const original = Number(line.product.selling_incl.toFixed(2));
  const [price, setPrice] = useState(String(line.price ?? original));
  const [discount, setDiscount] = useState(String(line.discountPercent ?? 0));
  const [error, setError] = useState<string | null>(null);

  const parsedPrice = canPrice ? Number(price) : original;
  const parsedDiscount = canDiscount ? Number(discount) : 0;
  const preview = cartUnitPrice({
    ...line,
    price: Number.isFinite(parsedPrice) ? parsedPrice : original,
    discountPercent: Number.isFinite(parsedDiscount) ? parsedDiscount : 0,
  }, saleDiscount);

  const submit = () => {
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError("Enter a valid unit price.");
      return;
    }
    if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > 100) {
      setError("Discount must be between 0 and 100%.");
      return;
    }
    onSave({
      price: canPrice && Number(parsedPrice.toFixed(2)) !== original ? Number(parsedPrice.toFixed(2)) : undefined,
      discountPercent: canDiscount && parsedDiscount > 0 ? Number(parsedDiscount.toFixed(2)) : undefined,
    });
  };

  return (
    <Modal open onClose={onClose} title="Edit line" size="sm">
      <div className="space-y-3">
        <div className="rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-600">
          {line.product.name} · list{" "}
          <span className="font-mono font-semibold text-ink-800">{formatMoney(original)}</span>
        </div>

        {canPrice && (
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="line-unit-price">
              Unit price
            </label>
            <input
              id="line-unit-price"
              className="input"
              type="number"
              min={0}
              step="0.01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
        )}

        {canDiscount && (
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="line-discount">
              Discount %
            </label>
            <input
              id="line-discount"
              className="input"
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </div>
        )}

        <div className="flex items-center justify-between rounded-lg bg-ink-50 px-3 py-2 text-xs">
          <span className="text-ink-500">New line total</span>
          <span className="font-semibold text-ink-900">{formatMoney(lineNet(preview, line.qty))}</span>
        </div>

        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={submit}>
            Apply
          </button>
        </div>
      </div>
    </Modal>
  );
}

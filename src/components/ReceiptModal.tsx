/* eslint-disable react-hooks/exhaustive-deps */
import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Modal } from "./Modal";
import { formatMoney, formatDate, round2 } from "../lib/money";
import { getConnectionLabel, printReceipt, printCreditSlip, type ReceiptPrintData } from "../lib/printer";
import { usePrinterSettings } from "../hooks/usePrinterSettings";
import { Spinner } from "./Spinner";

export type TaxSummaryEntry = { tax_rate: string; tax_amount: number; taxable_amount: number };
export type ReceiptData = ReceiptPrintData;

function methodLabel(m: string): string {
  if (m === "mobile_money") return "Mobile Money";
  if (!m) return "Paid";
  return m.charAt(0).toUpperCase() + m.slice(1);
}

export function ReceiptModal({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const { printer, loading: printerLoading } = usePrinterSettings();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrSettled, setQrSettled] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [slipPrinting, setSlipPrinting] = useState(false);
  const [printResult, setPrintResult] = useState<{ kind: "success" | "error"; message: string; detail?: string } | null>(null);
  const [slipResult, setSlipResult] = useState<{ kind: "success" | "error"; message: string; detail?: string } | null>(null);
  const [showSystemFallback, setShowSystemFallback] = useState(false);
  const autoPrintStarted = useRef(false);

  useEffect(() => {
    const qrSource = data.receiptUrl || data.invoiceId;
    setQrSettled(false);
    if (!qrSource) {
      setQrDataUrl(null);
      setQrSettled(true);
      return;
    }

    let active = true;
    QRCode.toDataURL(qrSource, { margin: 1, width: 280, errorCorrectionLevel: "M" })
      .then((value) => {
        if (active) {
          setQrDataUrl(value);
          setQrSettled(true);
        }
      })
      .catch(() => {
        if (active) {
          setQrDataUrl(null);
          setQrSettled(true);
        }
      });

    return () => {
      active = false;
    };
  }, [data.receiptUrl, data.invoiceId]);

  // Note: handlePrint intentionally captures `data` by closure; effects below depend on
  // printer state, not data changes.
  const handlePrint = useCallback(async (forceBrowser = false) => {
    if (printing) return;
    autoPrintStarted.current = true;
    setPrinting(true);
    setPrintResult(null);
    setShowSystemFallback(false);

    try {
      const result = await printReceipt(data, printer, { qrDataUrl, forceBrowser });
      if (result.ok) {
        setPrintResult({
          kind: "success",
          message: result.message,
          detail: result.detail,
        });
      } else {
        setPrintResult({
          kind: "error",
          message: result.message,
          detail: result.detail,
        });
        if (result.fallbackAvailable) setShowSystemFallback(true);
      }
    } catch (err) {
      setPrintResult({
        kind: "error",
        message: "The receipt could not be printed.",
        detail: err instanceof Error ? err.message : String(err),
      });
      setShowSystemFallback(true);
    } finally {
      setPrinting(false);
    }
  }, [printer, qrDataUrl, printing]);

  const handlePrintCreditSlip = async () => {
    const balanceDue = Number(data.balanceDue ?? 0);
    if (slipPrinting || balanceDue <= 0) return;
    setSlipPrinting(true);
    setSlipResult(null);
    try {
      const result = await printCreditSlip(
        {
          slipNo: String(data.rcptNo ?? data.localReceiptNo ?? data.invoiceId.slice(0, 8)),
          date: data.createdAt,
          brandName: data.brandName,
          companyAddress: data.companyAddress,
          cashierName: data.cashierName,
          customerName: data.customerName?.trim() || "Customer",
          items: data.lines.map((l) => ({
            description: l.description,
            qty: l.qty,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
          })),
          total: data.total,
          paid: round2(data.total - balanceDue),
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

  // Auto print once the saved printer settings and fiscal QR are ready. A
  // configured Bluetooth printer that has not been granted permission yet will
  // still need a manual print tap so the browser can show its device picker.
  useEffect(() => {
    if (!printer?.auto_print || printerLoading || !qrSettled || autoPrintStarted.current) return;
    const timer = window.setTimeout(() => {
      if (autoPrintStarted.current) return;
      void handlePrint(false);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [printer, printerLoading, qrSettled, printing]);

  const printerLabel = printer?.connection_type === "bluetooth"
    ? `Bluetooth${printer.bluetooth_device_name ? ` · ${printer.bluetooth_device_name}` : ""}`
    : printer?.connection_type && printer.connection_type !== "none"
      ? getConnectionLabel(printer.connection_type)
      : null;
  const balanceDue = Number(data.balanceDue ?? 0);

  return (
    <Modal open onClose={onClose} title="Sale completed" size="sm">
      <div className="space-y-4">
        <div className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-emerald-700">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
          <span className="text-sm font-semibold">Sale completed successfully</span>
        </div>

        {/* On-screen preview */}
        <div className="receipt-paper max-h-[52dvh] overflow-y-auto overscroll-contain rounded-lg border border-ink-200 bg-white p-4 font-mono text-xs text-ink-900">
          <div className="text-center font-bold text-base">{data.brandName ?? "RETAIL POS"}</div>
          <div className="text-center text-[10px]">{data.companyAddress ?? "Lusaka, Zambia"}</div>
          <div className="text-center text-[10px]">TPIN: {data.tpin || "—"}</div>
          <div className="border-t border-dashed border-ink-300 my-1.5" />
          <div className="flex justify-between"><span>Receipt #:</span><span>{data.rcptNo ?? data.localReceiptNo ?? "Pending"}</span></div>
          <div className="flex justify-between"><span>Date:</span><span>{formatDate(data.createdAt)}</span></div>
          <div className="flex justify-between"><span>Cashier:</span><span>{data.cashierName?.trim() || "Unknown"}</span></div>
          {data.customerName && <div className="flex justify-between"><span>Customer:</span><span>{data.customerName}</span></div>}
          <div className="border-t border-dashed border-ink-300 my-1.5" />
          <table className="w-full">
            <thead><tr className="font-bold"><td className="text-left">Item</td><td className="text-center">Qty</td><td className="text-right">Amount</td></tr></thead>
            <tbody>
              {data.lines.map((l, i) => (
                <tr key={i}>
                  <td>{l.description}<br /><span className="text-[10px] text-ink-500">@ {formatMoney(l.unitPrice)} × {l.qty}</span></td>
                  <td className="text-center">{l.qty}</td>
                  <td className="text-right">{formatMoney(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-dashed border-ink-300 my-1.5" />
          <div className="flex justify-between"><span>Subtotal:</span><span>{formatMoney(data.subtotal)}</span></div>
          <div className="flex justify-between"><span>Taxable:</span><span>{formatMoney(data.taxable)}</span></div>
          {data.salesTaxSummary && data.salesTaxSummary.length > 0 ? (
            data.salesTaxSummary.map((t, i) => (
              <div key={i} className="flex justify-between"><span>VAT {t.tax_rate}:</span><span>{formatMoney(t.tax_amount)}</span></div>
            ))
          ) : (
            <div className="flex justify-between"><span>VAT:</span><span>{formatMoney(data.tax)}</span></div>
          )}
          <div className="border-t border-dashed border-ink-300 my-1.5" />
          <div className="flex justify-between font-bold text-base"><span>TOTAL:</span><span>{formatMoney(data.total)}</span></div>
          {data.payments && data.payments.length > 1 ? (
            <>
              <div className="flex justify-between"><span>Payment:</span><span>Split payment</span></div>
              {data.payments.map((p, i) => (
                <div key={i} className="flex justify-between"><span>{methodLabel(p.method)}</span><span>{formatMoney(p.amount)}</span></div>
              ))}
            </>
          ) : (
            <div className="flex justify-between"><span>Payment:</span><span>{methodLabel(data.paymentMethod)}</span></div>
          )}
          {(!data.payments || data.payments.length <= 1) && data.paymentMethod === "cash" && data.tendered > 0 && (
            <>
              <div className="flex justify-between"><span>Tendered:</span><span>{formatMoney(data.tendered)}</span></div>
              <div className="flex justify-between"><span>Change:</span><span>{formatMoney(data.change)}</span></div>
            </>
          )}
          {balanceDue > 0 && (
            <div className="flex justify-between font-bold"><span>Balance due:</span><span>{formatMoney(balanceDue)}</span></div>
          )}
          <div className="border-t border-dashed border-ink-300 my-1.5" />
          {qrDataUrl && data.zraEnabled !== false && (
            <div className="flex justify-center my-2">
              <img src={qrDataUrl} width={140} height={140} alt="ZRA QR Code" className="h-[140px] w-[140px]" />
            </div>
          )}
          {data.zraEnabled === false ? (
            <div className="text-center text-[10px]">Not fiscalised — ZRA compliance is off</div>
          ) : data.fiscalised ? (
            <div className="text-[10px] space-y-0.5">
              {data.serialNumber && <div>Serial: {data.serialNumber}</div>}
              <div>SDC ID: {data.sdcId ?? "—"}</div>
              <div>MRC No: {data.mrcNo ?? "—"}</div>
              {data.intrlData && <div className="break-all">Internal: {data.intrlData}</div>}
              {data.rcptSign && <div className="break-all">Sign: {data.rcptSign}</div>}
              <div className="text-center font-bold">*** Fiscalised ***</div>
            </div>
          ) : (
            <div className="text-center text-[10px]">ZRA fiscalisation pending</div>
          )}
          <div className="border-t border-dashed border-ink-300 my-1.5" />
          <div className="text-center text-[10px]">{data.footerText ?? "Thank you for shopping with us!"}</div>
        </div>

        <div className="rounded-lg bg-ink-50 px-3 py-2 text-[11px] text-ink-500">
          {printerLoading ? (
            <span className="inline-flex items-center gap-1.5"><Spinner size={12} /> Checking printer…</span>
          ) : printerLabel ? (
            <span>Configured printer: <span className="font-medium text-ink-700">{printerLabel}</span></span>
          ) : (
            <span>No printer configured. Receipts open in the Android/browser print dialog.</span>
          )}
        </div>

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

        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" onClick={onClose} disabled={printing || slipPrinting}>Skip</button>
          {balanceDue > 0 && (
            <button className="btn-outline" onClick={() => void handlePrintCreditSlip()} disabled={slipPrinting || printerLoading}>
              {slipPrinting ? <Spinner size={16} /> : null}
              {slipPrinting ? "Printing…" : "Print credit slip"}
            </button>
          )}
          {showSystemFallback && (
            <button className="btn-outline" onClick={() => void handlePrint(true)} disabled={printing}>
              Use system print
            </button>
          )}
          <button className="btn-primary" onClick={() => void handlePrint(false)} disabled={printing || printerLoading}>
            {printing ? <Spinner size={16} /> : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9V2h12v7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect width="12" height="8" x="6" y="14" /></svg>
            )}
            {printing ? "Printing…" : "Print receipt"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

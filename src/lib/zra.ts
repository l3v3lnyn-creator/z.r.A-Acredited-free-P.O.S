import { supabase, FUNCTIONS_URL, ANON_KEY } from "./supabase";
import type { InvoiceLine, ZraInvoice } from "./types";

/**
 * The ZRA proxy is deployed with `verify_jwt = false` so it can verify the
 * caller itself. Always send the signed-in user's access token, never the
 * public anon key.
 */
async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return {
    Authorization: `Bearer ${token ?? ANON_KEY}`,
    apikey: ANON_KEY,
    "Content-Type": "application/json",
    "X-Client-Info": "retail-pos",
  };
}

export interface FiscaliseResult {
  ok: boolean; status: number; data: unknown; error?: string;
}

export interface RetryResult {
  ok: boolean; status: number; data: unknown; error?: string;
}

export async function retryInvoice(invoiceId: string): Promise<RetryResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=retry`, {
      method: "POST", headers: await authHeaders(),
      body: JSON.stringify({ invoice_id: invoiceId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: (data as { ok?: boolean })?.ok !== false, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export async function retryAllFailed(): Promise<RetryResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=retry-all`, {
      method: "POST", headers: await authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

/**
 * Checks the saved provider credentials without creating a sale. DigiTax uses
 * the read-only business info endpoint; VSDC uses the category lookup.
 */
export async function testZraConnection(): Promise<RetryResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=test`, {
      method: "GET", headers: await authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    const d = (data ?? {}) as Record<string, unknown>;
    const ok = res.ok && d.ok !== false;
    return {
      ok,
      status: res.status,
      data,
      error: ok ? undefined : extractError(data),
    };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export interface RegisterCustomerParams {
  customer_name: string;
  customer_tpin?: string;
  email?: string;
  phone?: string;
  address?: string;
  is_lpo?: boolean;
}

export async function registerCustomer(params: RegisterCustomerParams): Promise<RetryResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=customer`, {
      method: "POST", headers: await authHeaders(),
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export interface RefundResult {
  ok: boolean; status: number; data: unknown; error?: string;
  refundId?: string;
}

export async function processRefund(invoiceId: string, reason?: string): Promise<RefundResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=refund`, {
      method: "POST", headers: await authHeaders(),
      body: JSON.stringify({ invoice_id: invoiceId, reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: (data as { ok?: boolean })?.ok !== false, status: res.status, data, refundId: (data as { refund_id?: string })?.refund_id };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export interface StockMovementParams {
  item_code: string; quantity: number; action: "ADD" | "SUBTRACT"; movement_type: string;
}

export async function reportStockMovement(params: StockMovementParams): Promise<RetryResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=stock-movement`, {
      method: "POST", headers: await authHeaders(),
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: (data as { ok?: boolean })?.ok !== false, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export async function registerItem(productId: string): Promise<RetryResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=item-register`, {
      method: "POST", headers: await authHeaders(),
      body: JSON.stringify({ product_id: productId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: (data as { ok?: boolean })?.ok !== false, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export async function fiscaliseInvoice(params: {
  localid: string; user?: string; lines: InvoiceLine[]; refund?: boolean;
  payment_type_code?: string; kind?: string; customer_id?: string | null;
}): Promise<FiscaliseResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=invoice`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({
        localid: params.localid,
        user: params.user || "POS",
        lines: params.lines,
        refund: params.refund || false,
        payment_type_code: params.payment_type_code,
        kind: params.kind,
        customer_id: params.customer_id ?? undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export interface SaleDetailsResult {
  ok: boolean;
  status: number;
  data: unknown;
  error?: string;
  queue_status?: string | null;
  complete?: boolean;
  receipt_url?: string | null;
  serial_number?: string | null;
  receipt_number?: number | null;
  internal_data?: string | null;
  receipt_signature?: string | null;
  mrc_no?: string | null;
  sdc_id?: string | null;
  sales_tax_summary?: unknown;
  sale_number?: string | null;
  source?: string;
}

export async function getSaleDetails(invoiceId: string): Promise<SaleDetailsResult> {
  try {
    const res = await fetch(`${FUNCTIONS_URL}/zra-proxy?action=sale-details`, {
      method: "POST", headers: await authHeaders(),
      body: JSON.stringify({ invoice_id: invoiceId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, data, error: extractError(data) };
    const d = data as Record<string, unknown>;
    return {
      ok: true, status: res.status, data,
      queue_status: (d.queue_status as string) ?? null,
      complete: (d.complete as boolean) ?? false,
      receipt_url: (d.receipt_url as string) ?? null,
      serial_number: (d.serial_number as string) ?? null,
      receipt_number: (d.receipt_number as number) ?? null,
      internal_data: (d.internal_data as string) ?? null,
      receipt_signature: (d.receipt_signature as string) ?? null,
      mrc_no: (d.mrc_no as string) ?? null,
      sdc_id: (d.sdc_id as string) ?? null,
      sales_tax_summary: normalizeTaxSummary(d.sales_tax_summary),
      sale_number: (d.sale_number as string) ?? null,
      source: (d.source as string) ?? "vsdc",
    };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: (e as Error).message };
  }
}

export function buildZraReceiptUrl(tpin: string, branchId: string, rcptSign: string, sandbox = false): string {
  const host = sandbox ? "sandboxportal.zra.org.zm" : "portal.zra.org.zm";
  const tpinPadded = tpin.padStart(10, "0").slice(0, 10);
  const branchPadded = branchId.padStart(3, "0").slice(0, 3);
  return `https://${host}/common/link/ebm/receipt/indexEbmReceiptData?Data=${tpinPadded}${branchPadded}${rcptSign}`;
}

export async function pollSaleDetails(invoiceId: string, maxAttempts = 10, intervalMs = 2000): Promise<SaleDetailsResult> {
  for (let i = 0; i < maxAttempts; i++) {
    const result = await getSaleDetails(invoiceId);
    if (result.ok && result.complete) return result;
    if (i < maxAttempts - 1) await new Promise((r) => setTimeout(r, intervalMs));
  }
  return getSaleDetails(invoiceId);
}

function normalizeTaxSummary(value: unknown): unknown {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const d = value as Record<string, unknown>;
    const taxable = Number(d.taxable_amount_vat ?? 0);
    const tax = Number(d.tax_amount_vat ?? 0);
    if (taxable > 0 || tax > 0) {
      return [{ tax_rate: "16%", tax_amount: tax, taxable_amount: taxable }];
    }
  }
  return null;
}

export function mapFiscalResponse(data: unknown): Partial<ZraInvoice> {
  const d = (data ?? {}) as Record<string, unknown>;

  // DigiTax returns the sale object directly. Its status is queued with ZRA,
  // so "pending" is a valid accepted state and must not be marked fiscalised.
  if (typeof d.id === "string" && (d.status != null || d.sale_number != null)) {
    const rawStatus = d.status != null ? String(d.status) : null;
    const saleStatus = rawStatus === "completed" ? "fiscalised" : rawStatus === "failed" ? "failed" : "pending";
    return {
      digitax_id: d.id,
      sale_number: (d.sale_number as string) ?? null,
      receipt_url: (d.receipt_url as string) ?? null,
      serial_number: (d.serial_number as string) ?? null,
      sales_tax_summary: normalizeTaxSummary(d.sales_tax_summary),
      queue_status: rawStatus,
      sale_status: saleStatus,
      processed: saleStatus === "fiscalised",
      result_code: rawStatus,
      result_message: null,
      sdc_id: (d.sdc_id as string) ?? null,
      intrl_data: (d.internal_data as string) ?? null,
      rcpt_sign: (d.receipt_signature as string) ?? null,
      rcpt_no: (d.receipt_number as number) ?? null,
      kind: (d.kind as string) ?? "NORMAL",
      customer_id: (d.customer_id as string) ?? null,
    };
  }

  const response = (d.response ?? {}) as Record<string, unknown>;
  const resultDt = (d.result_dt ?? d.date ?? null) as string | null;
  const code = d.code != null ? String(d.code) : response.Code != null ? String(response.Code) : null;
  const message = (d.message as string) ?? (response.Message as string) ?? null;
  const processed = code === "000" || code === "0";
  return {
    result_code: code, result_message: message, processed, result_dt: resultDt,
    mrc_no: (d.mrc_no as string) ?? (response.MRC as string) ?? null,
    sdc_id: (d.sdc_id as string) ?? (response.SDC_ID as string) ?? null,
    intrl_data: (d.intrl_data as string) ?? (response.IntrlData as string) ?? null,
    rcpt_sign: (d.rcpt_sign as string) ?? (response.RcptSign as string) ?? null,
    rcpt_no: (d.rcpt_no as number) ?? (response.RcptNo as number) ?? null,
    tot_rcpt_no: (d.tot_rcpt_no as number) ?? (response.TotRcptNo as number) ?? null,
    vsdc_rcpt_pbct_date: (d.vsdc_rcpt_pbct_date as string) ?? (response.VsdcRcptPbctDate as string) ?? null,
    sale_status: processed ? "fiscalised" : "pending",
  };
}

function extractError(data: unknown): string {
  if (!data) return "Unknown error";
  const d = data as Record<string, unknown>;
  if (typeof d.error === "string") return d.error;
  if (typeof d.message === "string") return d.message;
  return JSON.stringify(data);
}

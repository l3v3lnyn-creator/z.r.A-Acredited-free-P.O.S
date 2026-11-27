import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

interface ZraConfig {
  id: string; store_id: string; api_key: string; base_url: string; tpin: string; branch_id: string;
  device_id: string; merchant_no: string; currency: string; vsdc_serial: string;
  environment: string; timeout: number;
  digitax_api_key: string; digitax_base_url: string; digitax_environment: string;
}

interface InvoiceLine {
  plu: string; qty: number; description?: string; lineTotal?: number;
  discountPercent?: number; recommendedRetail?: number; expire?: string; newQty?: number;
}

interface InvoiceRequest {
  localid: string; user?: string; lines: InvoiceLine[]; refund?: boolean;
  auditNumber?: number; customer_id?: string | null; sales_type?: string; kind?: string;
  customer_tpin?: string; customer_name?: string; customer_phone?: string;
  payment_type_code?: string; callback_url?: string; exchange_rate?: number;
  destination_country_code?: string; lpo_number?: string;
}

type ZraProduct = Record<string, unknown> & {
  id: string; plu: string; name: string; vat_cat?: string | null;
  selling_incl?: number | null; country_of_origin?: string | null;
  item_cls_cd?: string | null; item_ty_cd?: string | null;
  pkg_unit_cd?: string | null; qty_unit_cd?: string | null;
  tax_ty_cd?: string | null; stock_quantity?: number | null;
  bar_code?: string | null; recommended_retail_price?: number | null;
  ipl_category_code?: string | null; tl_category_code?: string | null;
  excise_category_code?: string | null; tot_category_code?: string | null;
  insurable?: boolean | null; digitax_id?: string | null;
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const STAFF_ROLES = ["admin", "manager", "cashier"];

const DIGITAX_DEFAULT_BASE = "https://api.digitax.tech/zm/v1";
const DIGITAX_PACKAGE_UNITS = new Set([
  "AM", "BA", "BC", "BE", "BF", "BG", "BJ", "BK", "BL", "BQ", "BR", "BV", "BZ",
  "CA", "CH", "CJ", "CL", "CR", "CS", "CT", "CTN", "CY", "DR", "GT", "HH", "IZ",
  "JR", "JU", "JY", "KZ", "LZ", "NT", "OU", "PD", "PG", "PI", "PO", "PU", "RL",
  "RO", "RZ", "SK", "TY", "VG", "VL", "VO", "VQ", "VR", "VT", "VY", "ML", "TN",
]);
const DIGITAX_QTY_UNITS = new Set([
  "4B", "AV", "BA", "BE", "BG", "BL", "BLL", "BX", "CA", "CEL", "CMT", "CR",
  "DR", "DZ", "GLL", "GRM", "GRO", "KG", "KTM", "KWT", "L", "LBR", "LK", "LTR",
  "M", "M2", "M3", "MGM", "MTR", "MWT", "NO", "NX", "PA", "PG", "PR", "RL", "RO",
  "SET", "ST", "TNE", "TU", "U", "YRD",
]);

function isPlaceholderKey(value: unknown): boolean {
  const key = String(value ?? "").trim();
  return !key || key.startsWith("Mak8Tech") || key.toLowerCase().startsWith("placeholder");
}

function hasDigitax(config: ZraConfig): boolean {
  return !isPlaceholderKey(config.digitax_api_key);
}

function hasVsdc(config: ZraConfig): boolean {
  return !isPlaceholderKey(config.api_key);
}

function todayInLusaka(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lusaka", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function normalizeSaleKind(value?: string | null): "NORMAL" | "LPO" | "EXPORT" {
  const kind = String(value ?? "NORMAL").toUpperCase();
  return kind === "LPO" || kind === "EXPORT" ? kind : "NORMAL";
}

function mapSaleStatus(status?: string | null): string {
  if (status === "completed" || status === "complete") return "fiscalised";
  if (status === "failed") return "failed";
  return "pending";
}

function normalizeItemClassCode(value: unknown): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length >= 8) return digits.slice(0, 8);
  return "99030000";
}

function normalizePackageUnit(value: unknown): string {
  const code = String(value ?? "").trim().toUpperCase();
  return DIGITAX_PACKAGE_UNITS.has(code) ? code : "NT";
}

function normalizeQuantityUnit(value: unknown): string {
  const code = String(value ?? "").trim().toUpperCase();
  if (DIGITAX_QTY_UNITS.has(code)) return code;
  if (["UOS", "UNIT", "UNITS", "PCS", "PIECE", "PIECES"].includes(code)) return "U";
  return "U";
}

function mapVatCategory(product: ZraProduct): string {
  const vat = String(product.vat_cat ?? "").toUpperCase();
  if (vat === "STANDARD_RATED") return "A";
  if (vat === "ZERO_RATED") return "C3";
  if (vat === "EXEMPT") return "D";
  if (vat === "NOT_TAXABLE") return "E";
  const tax = String(product.tax_ty_cd ?? "").toUpperCase();
  return ["A", "B", "C1", "C2", "C3", "D", "E", "RVAT"].includes(tax) ? tax : "A";
}

function digitaxErrorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const data = body as Record<string, unknown>;
    if (typeof data.error === "string") return data.error;
    if (typeof data.message === "string") return data.message;
    if (data.metadata && typeof data.metadata === "object") {
      const details = Object.entries(data.metadata as Record<string, unknown>)
        .map(([key, value]) => `${key}: ${String(value)}`).join(", ");
      if (details) return details;
    }
  }
  return `DigiTax request failed (${status})`;
}

function buildDigitaxItemPayload(product: ZraProduct): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    item_class_code: normalizeItemClassCode(product.item_cls_cd),
    item_type_code: ["1", "2", "3"].includes(String(product.item_ty_cd ?? "")) ? String(product.item_ty_cd) : "2",
    item_name: product.name,
    origin_nation_code: String(product.country_of_origin ?? "ZM").toUpperCase().slice(0, 2) || "ZM",
    package_unit_code: normalizePackageUnit(product.pkg_unit_cd),
    quantity_unit_code: normalizeQuantityUnit(product.qty_unit_cd),
    vat_category_code: mapVatCategory(product),
    default_unit_price: Math.max(0.0001, round4(Number(product.selling_incl) || 0.0001)),
    stock_quantity: Math.max(0, Number(product.stock_quantity) || 0),
    insurable: Boolean(product.insurable),
  };
  if (product.bar_code) payload.bar_code = product.bar_code;
  if (product.recommended_retail_price != null) {
    payload.recommended_retail_price = Math.max(0, round4(Number(product.recommended_retail_price) || 0));
  }
  if (product.ipl_category_code) payload.ipl_category_code = product.ipl_category_code;
  if (product.tl_category_code) payload.tl_category_code = product.tl_category_code;
  if (product.excise_category_code) payload.excise_category_code = product.excise_category_code;
  if (product.tot_category_code) payload.tot_category_code = product.tot_category_code;
  return payload;
}

function buildDigitaxSaleItem(line: InvoiceLine, itemId: string): Record<string, unknown> {
  const quantity = Math.max(0.0001, Math.abs(Number(line.qty) || 1));
  const fallbackUnit = line.lineTotal != null && quantity > 0 ? Math.abs(Number(line.lineTotal)) / quantity : 0.0001;
  const unitPrice = Math.max(0.0001, round4(Number(line.recommendedRetail) || fallbackUnit || 0.0001));
  const gross = round4(quantity * unitPrice);
  const lineTotal = line.lineTotal != null ? Math.abs(Number(line.lineTotal)) : gross;
  const discountAmount = Math.max(0, round4(gross - lineTotal));
  return {
    item_id: itemId,
    quantity: round4(quantity),
    unit_price: unitPrice,
    package_unit_quantity: round4(quantity),
    discount_rate: 0,
    discount_amount: discountAmount,
    total_amount: Math.max(0.0001, round4(gross - discountAmount)),
  };
}

type StaffAuth =
  | { ok: true; userId: string; role: string; storeId: string }
  | { ok: false; status: number; error: string };

async function requireStaff(req: Request): Promise<StaffAuth> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { ok: false, status: 401, error: "Sign in required" };

  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) return { ok: false, status: 401, error: "Invalid or expired session" };

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile } = await admin
    .from("user_profiles")
    .select("active_store_id, is_active")
    .eq("id", data.user.id)
    .maybeSingle();

  const storeId = (profile as { active_store_id?: string | null } | null)?.active_store_id;
  const active = (profile as { is_active?: boolean } | null)?.is_active;
  if (!storeId || active === false) {
    return { ok: false, status: 403, error: "Select a store before using ZRA" };
  }

  const { data: membership } = await admin
    .from("store_members")
    .select("role, is_active")
    .eq("store_id", storeId)
    .eq("user_id", data.user.id)
    .maybeSingle();

  const role = (membership as { role?: string } | null)?.role;
  const memberActive = (membership as { is_active?: boolean } | null)?.is_active;
  if (!role || !STAFF_ROLES.includes(role) || memberActive === false) {
    return { ok: false, status: 403, error: "Staff access required for this store" };
  }
  return { ok: true, userId: data.user.id, role, storeId };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const auth = await requireStaff(req);
    if (!auth.ok) return jsonResponse(auth.status, { error: auth.error });

    const url = new URL(req.url);
    const action = url.searchParams.get("action") || "invoice";

    const managerActions = ["test", "retry-all", "refund", "product", "item-register", "stock-movement"];
    if (managerActions.includes(action) && !["admin", "manager"].includes(auth.role)) {
      return jsonResponse(403, { error: "Manager access required" });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const { data: configRow, error: cfgErr } = await supabase
      .from("zra_config").select("*").eq("store_id", auth.storeId).maybeSingle();
    if (cfgErr) throw cfgErr;
    const config = configRow as ZraConfig | null;
    if (!config) return jsonResponse(503, { error: "ZRA not configured for this store" });
    if (!hasDigitax(config) && !hasVsdc(config)) {
      return jsonResponse(503, { error: "ZRA is not connected. Add a DigiTax API key or VSDC Api-Key in Settings." });
    }

    if (action === "invoice") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const body = (await req.json()) as InvoiceRequest;
      if (body.refund && !["admin", "manager"].includes(auth.role)) {
        return jsonResponse(403, { error: "Manager access required for refunds" });
      }
      if (hasDigitax(config)) {
        const result = await createDigitaxSale(config, supabase, body);
        return jsonResponse(result.status, result.body);
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { error: "VSDC Api-Key is missing. Add a DigiTax API key or VSDC Api-Key in Settings." });
      }
      const payload = {
        tpin: config.tpin, user: body.user || "admin", lines: body.lines,
        refund: body.refund || false, localid: body.localid, auditNumber: body.auditNumber ?? 1,
      };
      const result = await callZra(config, "invoice/create", "POST", payload, supabase);
      return jsonResponse(result.status, result.body);
    }
    if (action === "product") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const body = await req.json();
      const result = await callZra(config, "product/create", "POST", body, supabase);
      return jsonResponse(result.status, result.body);
    }
    if (action === "item-register") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const { product_id } = await req.json() as { product_id: string };
      const { data: prod, error: prodErr } = await supabase
        .from("zra_products").select("*").eq("id", product_id).eq("store_id", auth.storeId).maybeSingle();
      if (prodErr || !prod) return jsonResponse(404, { error: "Product not found" });

      if (hasDigitax(config)) {
        const result = await registerDigitaxItem(config, supabase, prod as ZraProduct);
        if (result.error) {
          return jsonResponse(400, { ok: false, error: result.error, data: result.data ?? null });
        }
        return jsonResponse(200, { ok: true, data: result.data });
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { error: "VSDC Api-Key is missing. Add a DigiTax API key or VSDC Api-Key in Settings." });
      }

      const itemClsCd = prod.item_cls_cd ?? "5020290301";
      const payload = {
        tpin: config.tpin,
        itemCd: prod.item_cd ?? prod.plu,
        itemClsCd: itemClsCd,
        itemNm: prod.name,
        itemTyCd: prod.item_ty_cd ?? "2",
        itemStdCd: prod.bar_code ?? prod.plu,
        itemStdNm: prod.name,
        orgnNatCd: prod.country_of_origin ?? "ZM",
        pkgUnitCd: prod.pkg_unit_cd ?? "NT",
        qtyUnitCd: prod.qty_unit_cd ?? "UOS",
        taxTyCd: prod.tax_ty_cd ?? (prod.vat_cat === "STANDARD_RATED" ? "A" : "D"),
        useYn: prod.use_yn ?? "Y",
        dftPrc: Number(prod.selling_incl) || 0,
        dftQty: Number(prod.stock_quantity) || 0,
        addRslt: "0",
      };
      const result = await callZra(config, "items/save", "POST", payload, supabase);
      const resultCode = (result.body as Record<string, unknown>)?.code as string | undefined;
      const processed = result.status >= 200 && result.status < 300 && (resultCode === "000" || resultCode === "0");

      await supabase.from("zra_products").update({
        zra_registered: processed,
        item_status: processed ? "REGISTERED" : "FAILED",
        item_cd: (result.body as Record<string, unknown>)?.itemCd as string | null ?? prod.item_cd,
        item_cls_cd: itemClsCd,
        updated_at: new Date().toISOString(),
      }).eq("id", product_id).eq("store_id", auth.storeId);

      return jsonResponse(result.status, { ok: processed, data: result.body });
    }
    if (action === "test") {
      if (hasDigitax(config)) {
        const result = await callDigitax(config, "/info", "GET", null, supabase);
        const ok = result.status >= 200 && result.status < 300;
        return jsonResponse(ok ? 200 : result.status, {
          ok,
          provider: "digitax",
          data: result.body,
          error: ok ? undefined : digitaxErrorMessage(result.body, result.status),
        });
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { ok: false, provider: "none", error: "No ZRA credentials are configured." });
      }
      const result = await callZra(config, "category/search?search=", "GET", null, supabase);
      const body = (result.body ?? {}) as Record<string, unknown>;
      const code = body.code;
      const ok = result.status >= 200 && result.status < 300 && (code == null || code === "000" || code === "0");
      return jsonResponse(ok ? 200 : result.status, {
        ok,
        provider: "vsdc",
        data: result.body,
        error: ok ? undefined : String(body.message ?? `ZRA request failed (${result.status})`),
      });
    }
    if (action === "category") {
      if (!hasVsdc(config)) return jsonResponse(400, { error: "Category search is only available with VSDC credentials." });
      const search = url.searchParams.get("search") || "";
      const result = await callZra(config, `category/search?search=${encodeURIComponent(search)}`, "GET", null, supabase);
      return jsonResponse(result.status, result.body);
    }
    if (action === "retry") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const { invoice_id } = await req.json() as { invoice_id: string };
      const { data: inv, error: invErr } = await supabase
        .from("zra_invoices").select("*").eq("id", invoice_id).eq("store_id", auth.storeId).maybeSingle();
      if (invErr || !inv) return jsonResponse(404, { error: "Invoice not found" });

      if (hasDigitax(config)) {
        const result = inv.digitax_id
          ? await refreshDigitaxSale(config, supabase, inv)
          : await createDigitaxSale(config, supabase, {
            localid: inv.localid,
            user: inv.user_name,
            lines: inv.lines as InvoiceLine[],
            refund: inv.refund || false,
            auditNumber: inv.audit_number ?? 1,
            customer_id: inv.customer_id ?? null,
            kind: inv.kind ?? "NORMAL",
          });
        const sale = (result.body ?? {}) as Record<string, unknown>;
        const accepted = result.status >= 200 && result.status < 300;
        const processed = accepted && mapSaleStatus(String(sale.status ?? "")) === "fiscalised";
        await supabase.from("zra_invoices").update({
          retry_count: (inv.retry_count ?? 0) + 1,
          last_retry_at: new Date().toISOString(),
          next_retry_at: processed ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        }).eq("id", invoice_id).eq("store_id", auth.storeId);
        return jsonResponse(result.status, { ok: accepted, pending: accepted && !processed, data: result.body });
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { error: "VSDC Api-Key is missing. Add a DigiTax API key or VSDC Api-Key in Settings." });
      }

      const payload = {
        tpin: config.tpin, user: inv.user_name, lines: inv.lines,
        refund: inv.refund || false, localid: inv.localid, auditNumber: inv.audit_number ?? 1,
      };
      const result = await callZra(config, "invoice/create", "POST", payload, supabase);

      const resultCode = (result.body as Record<string, unknown>)?.code as string | undefined;
      const processed = result.status >= 200 && result.status < 300 && (resultCode === "000" || resultCode === "0");

      await supabase.from("zra_invoices").update({
        result_code: resultCode ? String(resultCode) : null,
        result_message: (result.body as Record<string, unknown>)?.message as string | null ?? null,
        processed,
        sale_status: processed ? "fiscalised" : "failed",
        retry_count: (inv.retry_count ?? 0) + 1,
        last_retry_at: new Date().toISOString(),
        next_retry_at: processed ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        mrc_no: (result.body as Record<string, unknown>)?.mrc_no as string | null ?? null,
        sdc_id: (result.body as Record<string, unknown>)?.sdc_id as string | null ?? null,
        intrl_data: (result.body as Record<string, unknown>)?.intrl_data as string | null ?? null,
        rcpt_sign: (result.body as Record<string, unknown>)?.rcpt_sign as string | null ?? null,
        rcpt_no: (result.body as Record<string, unknown>)?.rcpt_no as number | null ?? null,
      }).eq("id", invoice_id).eq("store_id", auth.storeId);

      return jsonResponse(result.status, { ok: processed, data: result.body });
    }
    if (action === "customer") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const body = await req.json() as {
        customer_name?: string; customer_tpin?: string; email?: string;
        phone?: string; address?: string; is_lpo?: boolean;
      };
      if (hasDigitax(config)) {
        if (!body.customer_name || !body.customer_tpin || !body.phone) {
          return jsonResponse(400, { error: "DigiTax customer sync requires a name, 10-digit TPIN, and phone number." });
        }
        const payload = {
          customer_name: body.customer_name,
          customer_tin: body.customer_tpin,
          phone: body.phone,
          email: body.email,
          address: body.address,
          is_lpo: body.is_lpo ?? false,
        };
        const result = await callDigitax(config, "/customers", "POST", payload, supabase);
        return jsonResponse(result.status, result.body);
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { error: "VSDC Api-Key is missing. Add a DigiTax API key or VSDC Api-Key in Settings." });
      }
      const result = await callZra(config, "customer/create", "POST", body, supabase);
      return jsonResponse(result.status, result.body);
    }
    if (action === "refund") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const { invoice_id, reason } = await req.json() as { invoice_id: string; reason?: string };
      const { data: origInv, error: origErr } = await supabase
        .from("zra_invoices").select("*").eq("id", invoice_id).eq("store_id", auth.storeId).maybeSingle();
      if (origErr || !origInv) return jsonResponse(404, { error: "Original invoice not found" });
      if (!origInv.processed) return jsonResponse(400, { error: "Original invoice was not fiscalised — cannot refund" });

      const refundLocalId = `RFD-${origInv.localid}`;
      const refundLines = (origInv.lines as InvoiceLine[]).map((l) => ({
        ...l, qty: -Math.abs(l.qty),
        lineTotal: -(l.lineTotal ?? 0),
      }));

      if (hasDigitax(config) && origInv.digitax_id) {
        const ensured = await ensureDigitaxItems(config, supabase, origInv.lines as InvoiceLine[]);
        if (ensured.error) return jsonResponse(400, { error: ensured.error });
        const creditItems = (origInv.lines as InvoiceLine[]).map((line) => {
          const itemId = ensured.ids.get(line.plu);
          if (!itemId) throw new Error(`No DigiTax item for ${line.plu}`);
          const item = buildDigitaxSaleItem({ ...line, qty: Math.abs(line.qty), lineTotal: Math.abs(line.lineTotal ?? 0) }, itemId);
          return item;
        });
        const creditPayload = {
          sale_id: origInv.digitax_id,
          return_date: todayInLusaka(),
          refund_reason_code: "01",
          trader_invoice_number: refundLocalId,
          items: creditItems,
        };
        const result = await callDigitax(config, "/credit-notes", "POST", creditPayload, supabase);
        const sale = (result.body ?? {}) as Record<string, unknown>;
        const rawStatus = sale.status != null ? String(sale.status) : null;
        const processed = result.status >= 200 && result.status < 300 && mapSaleStatus(rawStatus) === "fiscalised";

        const { data: refundInv } = await supabase.from("zra_invoices").insert({
          store_id: auth.storeId,
          localid: refundLocalId, tpin: config.tpin, user_name: origInv.user_name,
          lines: refundLines, refund: true, refund_number: (origInv.refund_number ?? 0) + 1,
          processed, sale_status: result.status >= 200 && result.status < 300 ? mapSaleStatus(rawStatus) : "failed",
          kind: "REFUND", sales_type: "N",
          digitax_id: (sale.id as string) ?? null,
          sale_number: (sale.sale_number as string) ?? null,
          receipt_url: (sale.receipt_url as string) ?? null,
          queue_status: rawStatus,
          rcpt_no: (sale.receipt_number as number) ?? null,
          intrl_data: (sale.internal_data as string) ?? null,
          rcpt_sign: (sale.receipt_signature as string) ?? null,
          sdc_id: (sale.sdc_id as string) ?? null,
          serial_number: (sale.serial_number as string) ?? null,
          sales_tax_summary: sale.sales_tax_summary ?? null,
          result_code: rawStatus,
          result_message: result.status >= 200 && result.status < 300 ? null : digitaxErrorMessage(result.body, result.status),
          tot_item_cnt: origInv.tot_item_cnt, tot_taxbl_amt: -(origInv.tot_taxbl_amt ?? 0),
          tot_tax_amt: -(origInv.tot_tax_amt ?? 0), tot_amt: -(origInv.tot_amt ?? 0),
        }).select("id").maybeSingle();

        if (refundInv) {
          await supabase.from("zra_invoices").update({
            refund: true, refund_number: (origInv.refund_number ?? 0) + 1,
          }).eq("id", invoice_id).eq("store_id", auth.storeId);
        }

        return jsonResponse(result.status, {
          ok: result.status >= 200 && result.status < 300,
          refund_id: (refundInv as { id?: string } | null)?.id ?? null,
          data: result.body,
        });
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { error: "VSDC Api-Key is missing. Add a DigiTax API key or VSDC Api-Key in Settings." });
      }

      const payload = {
        tpin: config.tpin, user: origInv.user_name, lines: refundLines,
        refund: true, localid: refundLocalId, auditNumber: (origInv.audit_number ?? 1) + 1,
      };
      const result = await callZra(config, "invoice/create", "POST", payload, supabase);
      const resultCode = (result.body as Record<string, unknown>)?.code as string | undefined;
      const processed = result.status >= 200 && result.status < 300 && (resultCode === "000" || resultCode === "0");

      const { data: refundInv } = await supabase.from("zra_invoices").insert({
        store_id: auth.storeId,
        localid: refundLocalId, tpin: config.tpin, user_name: origInv.user_name,
        lines: refundLines, refund: true, refund_number: (origInv.refund_number ?? 0) + 1,
        processed, sale_status: processed ? "fiscalised" : "failed",
        kind: "REFUND", sales_type: "N", result_code: resultCode ? String(resultCode) : null,
        result_message: (result.body as Record<string, unknown>)?.message as string | null ?? null,
        tot_item_cnt: origInv.tot_item_cnt, tot_taxbl_amt: -(origInv.tot_taxbl_amt ?? 0),
        tot_tax_amt: -(origInv.tot_tax_amt ?? 0), tot_amt: -(origInv.tot_amt ?? 0),
      }).select("id").maybeSingle();

      if (refundInv) {
        await supabase.from("zra_invoices").update({
          refund: true, refund_number: (origInv.refund_number ?? 0) + 1,
        }).eq("id", invoice_id).eq("store_id", auth.storeId);
      }

      return jsonResponse(result.status, { ok: processed, refund_id: (refundInv as { id?: string } | null)?.id ?? null, data: result.body });
    }
    if (action === "stock-movement") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const body = await req.json() as {
        item_code: string; quantity: number; action: string; movement_type: string;
      };
      if (hasDigitax(config)) {
        const itemCode = String(body.item_code ?? "").replace(/[,()]/g, "");
        const { data: prod } = await supabase
          .from("zra_products").select("id, digitax_id").eq("store_id", auth.storeId).or(`plu.eq.${itemCode},item_cd.eq.${itemCode}`).maybeSingle();
        const itemId = (prod as { digitax_id?: string | null } | null)?.digitax_id;
        if (!itemId) {
          return jsonResponse(400, { error: "This item is not registered in DigiTax. Register it before reporting stock." });
        }
        const payload = {
          item_id: itemId,
          quantity: Math.abs(body.quantity),
          action: body.action === "ADD" ? "ADD" : "DEDUCT",
          movement_type: body.movement_type,
        };
        const result = await callDigitax(config, "/stock/adjust", "PUT", payload, supabase);
        const data = (result.body ?? {}) as Record<string, unknown>;
        if (result.status >= 200 && result.status < 300) {
          await supabase.from("zra_stock_movements").insert({
            store_id: auth.storeId,
            item_id: itemId,
            item_code: (data.item_code as string) ?? body.item_code,
            quantity: Math.abs(body.quantity),
            action: payload.action,
            movement_type: body.movement_type,
            resulting_stock: (data.stock_quantity as number) ?? null,
            status: "reported",
            result_message: null,
          });
        }
        return jsonResponse(result.status, {
          ok: result.status >= 200 && result.status < 300,
          data: result.body,
          error: result.status >= 200 && result.status < 300 ? undefined : digitaxErrorMessage(result.body, result.status),
        });
      }
      if (!hasVsdc(config)) {
        return jsonResponse(503, { error: "VSDC Api-Key is missing. Add a DigiTax API key or VSDC Api-Key in Settings." });
      }
      const payload = {
        tpin: config.tpin, itemCode: body.item_code,
        quantity: Math.abs(body.quantity),
        action: body.action,
        movementType: body.movement_type,
      };
      const result = await callZra(config, "stock/saveStockIOList", "POST", payload, supabase);
      const resultCode = (result.body as Record<string, unknown>)?.code as string | undefined;
      const processed = result.status >= 200 && result.status < 300 && (resultCode === "000" || resultCode === "0");
      return jsonResponse(result.status, { ok: processed, data: result.body });
    }
    if (action === "sale-details") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const { invoice_id } = await req.json() as { invoice_id: string };
      const { data: inv, error: invErr } = await supabase
        .from("zra_invoices").select("*").eq("id", invoice_id).eq("store_id", auth.storeId).maybeSingle();
      if (invErr || !inv) return jsonResponse(404, { error: "Invoice not found" });

      const digitaxId = inv.digitax_id as string | null;

      if (digitaxId && hasDigitax(config)) {
        const result = await callDigitax(config, `/sales/${digitaxId}`, "GET", null, supabase);
        if (result.status < 200 || result.status >= 300) {
          return jsonResponse(result.status, {
            ok: false,
            source: "digitax",
            error: digitaxErrorMessage(result.body, result.status),
            data: result.body,
          });
        }

        const dtData = (result.body ?? {}) as Record<string, unknown>;
        const rawStatus = (dtData.status as string) ?? (dtData.queue_status as string) ?? null;
        const complete = rawStatus === "completed" || rawStatus === "complete";
        const failed = rawStatus === "failed";
        const receiptUrl = (dtData.receipt_url as string) ?? null;
        const serialNumber = (dtData.serial_number as string) ?? null;
        const receiptNumber = (dtData.receipt_number as string | number) ?? null;
        const internalData = (dtData.internal_data as string) ?? null;
        const receiptSignature = (dtData.receipt_signature as string) ?? null;
        const salesTaxSummary = (dtData.sales_tax_summary as unknown) ?? null;
        const saleNumber = (dtData.sale_number as string) ?? null;
        const sdcId = (dtData.sdc_id as string) ?? null;

        const updateFields: Record<string, unknown> = {
          queue_status: rawStatus,
          sale_status: complete ? "fiscalised" : failed ? "failed" : "pending",
          processed: complete,
        };
        if (receiptUrl) updateFields.receipt_url = receiptUrl;
        if (serialNumber) updateFields.serial_number = serialNumber;
        if (salesTaxSummary) updateFields.sales_tax_summary = salesTaxSummary;
        if (saleNumber) updateFields.sale_number = saleNumber;
        if (sdcId) updateFields.sdc_id = sdcId;
        if (receiptNumber != null) updateFields.rcpt_no = Number(receiptNumber);
        if (internalData) updateFields.intrl_data = internalData;
        if (receiptSignature) updateFields.rcpt_sign = receiptSignature;

        await supabase.from("zra_invoices").update(updateFields).eq("id", invoice_id).eq("store_id", auth.storeId);

        return jsonResponse(200, {
          ok: true,
          queue_status: rawStatus,
          status: rawStatus,
          sale_status: complete ? "fiscalised" : failed ? "failed" : "pending",
          complete,
          receipt_url: receiptUrl,
          serial_number: serialNumber,
          receipt_number: receiptNumber,
          internal_data: internalData,
          receipt_signature: receiptSignature,
          sales_tax_summary: salesTaxSummary,
          sale_number: saleNumber,
          sdc_id: sdcId,
          source: "digitax",
        });
      }

      const tpin = (inv.tpin as string) || config.tpin;
      const branchId = config.branch_id || "";
      const rcptSign = (inv.rcpt_sign as string) ?? null;
      const mrcNo = (inv.mrc_no as string) ?? null;
      const sdcId = (inv.sdc_id as string) ?? null;
      const intrlData = (inv.intrl_data as string) ?? null;
      const rcptNo = (inv.rcpt_no as number) ?? null;

      let receiptUrl: string | null = null;
      if (rcptSign && tpin && branchId) {
        const envHost = config.environment === "sandbox" ? "sandboxportal.zra.org.zm" : "portal.zra.org.zm";
        const tpinPadded = tpin.padStart(10, "0").slice(0, 10);
        const branchPadded = branchId.padStart(3, "0").slice(0, 3);
        receiptUrl = `https://${envHost}/common/link/ebm/receipt/indexEbmReceiptData?Data=${tpinPadded}${branchPadded}${rcptSign}`;
      }

      return jsonResponse(200, {
        ok: true,
        queue_status: inv.processed ? "complete" : "pending",
        complete: inv.processed,
        receipt_url: receiptUrl,
        serial_number: null,
        receipt_number: rcptNo,
        internal_data: intrlData,
        receipt_signature: rcptSign,
        mrc_no: mrcNo,
        sdc_id: sdcId,
        sales_tax_summary: null,
        source: "vsdc",
      });
    }
    if (action === "retry-all") {
      if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
      const { data: failed, error: fErr } = await supabase
        .from("zra_invoices").select("id, localid, user_name, lines, refund, audit_number, tpin, retry_count, digitax_id, customer_id, kind, sale_status")
        .eq("store_id", auth.storeId)
        .in("sale_status", ["failed", "pending"]).order("created_at", { ascending: true }).limit(50);
      if (fErr) return jsonResponse(500, { error: fErr.message });

      const results: Array<{ id: string; ok: boolean }> = [];
      for (const inv of (failed ?? [])) {
        if (hasDigitax(config)) {
          if (inv.refund || inv.kind === "REFUND") {
            results.push({ id: inv.id, ok: false });
            continue;
          }
          const result = inv.digitax_id
            ? await refreshDigitaxSale(config, supabase, inv)
            : await createDigitaxSale(config, supabase, {
              localid: inv.localid,
              user: inv.user_name,
              lines: inv.lines as InvoiceLine[],
              refund: false,
              auditNumber: inv.audit_number ?? 1,
              customer_id: inv.customer_id ?? null,
              kind: inv.kind ?? "NORMAL",
            });
          const sale = (result.body ?? {}) as Record<string, unknown>;
          const processed = result.status >= 200 && result.status < 300
            && mapSaleStatus(String(sale.status ?? "")) === "fiscalised";
          await supabase.from("zra_invoices").update({
            retry_count: (inv.retry_count ?? 0) + 1,
            last_retry_at: new Date().toISOString(),
            next_retry_at: processed ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          }).eq("id", inv.id).eq("store_id", auth.storeId);
          results.push({ id: inv.id, ok: processed });
          continue;
        }
        if (!hasVsdc(config)) {
          results.push({ id: inv.id, ok: false });
          continue;
        }

        const payload = {
          tpin: config.tpin, user: inv.user_name, lines: inv.lines,
          refund: inv.refund || false, localid: inv.localid, auditNumber: inv.audit_number ?? 1,
        };
        const result = await callZra(config, "invoice/create", "POST", payload, supabase);
        const resultCode = (result.body as Record<string, unknown>)?.code as string | undefined;
        const processed = result.status >= 200 && result.status < 300 && (resultCode === "000" || resultCode === "0");

        await supabase.from("zra_invoices").update({
          result_code: resultCode ? String(resultCode) : null,
          processed,
          sale_status: processed ? "fiscalised" : "failed",
          retry_count: (inv.retry_count ?? 0) + 1,
          last_retry_at: new Date().toISOString(),
          next_retry_at: processed ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        }).eq("id", inv.id).eq("store_id", auth.storeId);

        results.push({ id: inv.id, ok: processed });
      }
      return jsonResponse(200, { retried: results.length, succeeded: results.filter((r) => r.ok).length, results });
    }
    return jsonResponse(404, { error: `Unknown action: ${action}` });
  } catch (err) {
    return jsonResponse(500, { error: (err as Error).message });
  }
});

async function callZra(config: ZraConfig, endpoint: string, method: string, body: unknown, supabase: ReturnType<typeof createClient>): Promise<{ status: number; body: unknown }> {
  const base = config.base_url.replace(/\/$/, "");
  const fullUrl = `${base}/smartinv/${endpoint}`;
  const started = Date.now();
  let zraStatus = 0; let zraBody: unknown = null; let fetchErr: string | null = null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), (config.timeout || 30) * 1000);
    const res = await fetch(fullUrl, {
      method,
      headers: { "Content-Type": "application/json", "Api-Key": config.api_key },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    zraStatus = res.status;
    const text = await res.text();
    try { zraBody = JSON.parse(text); } catch { zraBody = { raw: text }; }
  } catch (e) { fetchErr = (e as Error).message; }

  const durationMs = Date.now() - started;
  const processed = zraStatus >= 200 && zraStatus < 300 && fetchErr === null;
  const resultCode = (zraBody && typeof zraBody === "object" && "code" in (zraBody as Record<string, unknown>)) ? String((zraBody as Record<string, unknown>).code) : fetchErr ? "NETWORK_ERROR" : String(zraStatus);
  const resultMessage = (zraBody && typeof zraBody === "object" && "message" in (zraBody as Record<string, unknown>)) ? String((zraBody as Record<string, unknown>).message) : fetchErr;

  try {
    await supabase.from("zra_api_logs").insert({
      store_id: config.store_id,
      endpoint, method, request_body: body, response_body: zraBody, http_status: zraStatus,
      result_code: resultCode, result_message: resultMessage, processed, duration_ms: durationMs,
    });
  } catch { /* ignore */ }

  if (fetchErr) return { status: 502, body: { error: fetchErr, code: "NETWORK_ERROR" } };
  return { status: zraStatus, body: zraBody };
}

async function callDigitax(
  config: ZraConfig,
  endpoint: string,
  method: string,
  body: unknown,
  supabase: ReturnType<typeof createClient>,
): Promise<{ status: number; body: unknown }> {
  const base = (config.digitax_base_url || DIGITAX_DEFAULT_BASE).replace(/\/$/, "");
  const fullUrl = `${base}${endpoint}`;
  const started = Date.now();
  let status = 0;
  let responseBody: unknown = null;
  let fetchErr: string | null = null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), (config.timeout || 30) * 1000);
    const res = await fetch(fullUrl, {
      method,
      headers: { "Content-Type": "application/json", "X-API-Key": config.digitax_api_key },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    status = res.status;
    const text = await res.text();
    try { responseBody = JSON.parse(text); } catch { responseBody = { raw: text }; }
  } catch (e) {
    fetchErr = (e as Error).message;
  }

  const durationMs = Date.now() - started;
  const ok = status >= 200 && status < 300 && fetchErr === null;
  const resultCode = fetchErr
    ? "NETWORK_ERROR"
    : String((responseBody as Record<string, unknown> | null)?.code ?? status);
  const resultMessage = fetchErr
    ?? String((responseBody as Record<string, unknown> | null)?.message ?? (ok ? "" : digitaxErrorMessage(responseBody, status)));

  try {
    await supabase.from("zra_api_logs").insert({
      store_id: config.store_id,
      endpoint: `digitax:${endpoint}`,
      method,
      request_body: body,
      response_body: responseBody,
      http_status: status,
      result_code: resultCode,
      result_message: resultMessage || null,
      processed: ok,
      duration_ms: durationMs,
    });
  } catch { /* ignore */ }

  if (fetchErr) return { status: 502, body: { error: fetchErr, code: "NETWORK_ERROR" } };
  return { status, body: responseBody };
}

async function registerDigitaxItem(
  config: ZraConfig,
  supabase: ReturnType<typeof createClient>,
  product: ZraProduct,
): Promise<{ id?: string; status?: string; data?: unknown; error?: string }> {
  const payload = buildDigitaxItemPayload(product);
  const result = await callDigitax(config, "/items", "POST", payload, supabase);
  const data = (result.body ?? {}) as Record<string, unknown>;

  if (result.status < 200 || result.status >= 300) {
    const message = digitaxErrorMessage(result.body, result.status);
    await supabase.from("zra_products").update({
      item_status: "FAILED",
      zra_registered: false,
      updated_at: new Date().toISOString(),
    }).eq("id", product.id).eq("store_id", config.store_id);
    return { data: result.body, error: message };
  }

  const id = typeof data.id === "string" ? data.id : undefined;
  const itemStatus = typeof data.status === "string" ? data.status : "PENDING";
  await supabase.from("zra_products").update({
    digitax_id: id ?? null,
    item_number: typeof data.item_number === "string" ? data.item_number : null,
    item_status: itemStatus,
    stock_quantity: typeof data.stock_quantity === "number" ? data.stock_quantity : product.stock_quantity,
    zra_registered: Boolean(id) && itemStatus !== "FAILED",
    updated_at: new Date().toISOString(),
  }).eq("id", product.id).eq("store_id", config.store_id);

  if (!id) return { data: result.body, error: "DigiTax created the item but did not return an item ID." };
  if (itemStatus === "FAILED") return { id, status: itemStatus, data: result.body, error: "DigiTax created the item but ZRA rejected it." };
  return { id, status: itemStatus, data: result.body };
}

async function ensureDigitaxItems(
  config: ZraConfig,
  supabase: ReturnType<typeof createClient>,
  lines: InvoiceLine[],
): Promise<{ ids: Map<string, string>; products: Map<string, ZraProduct>; error?: string }> {
  const ids = new Map<string, string>();
  const products = new Map<string, ZraProduct>();
  const seen = new Set<string>();

  for (const line of lines) {
    const plu = String(line.plu ?? "").trim();
    if (!plu || seen.has(plu)) continue;
    seen.add(plu);

    const { data: product, error } = await supabase
      .from("zra_products").select("*").eq("store_id", config.store_id).eq("plu", plu).maybeSingle();
    if (error || !product) {
      return { ids, products, error: `Product ${plu} is not in the ZRA catalogue.` };
    }

    const typedProduct = product as ZraProduct;
    let itemId = typedProduct.digitax_id ?? null;
    if (!itemId) {
      const registered = await registerDigitaxItem(config, supabase, typedProduct);
      if (registered.error || !registered.id) {
        return { ids, products, error: `Could not register ${typedProduct.name}: ${registered.error ?? "unknown error"}` };
      }
      itemId = registered.id;
    }
    ids.set(plu, itemId);
    products.set(plu, typedProduct);
  }

  return { ids, products };
}

async function createDigitaxSale(
  config: ZraConfig,
  supabase: ReturnType<typeof createClient>,
  body: InvoiceRequest,
): Promise<{ status: number; body: unknown }> {
  if (!body.localid) return { status: 400, body: { error: "Invoice reference (localid) is required." } };
  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    return { status: 400, body: { error: "An invoice needs at least one line item." } };
  }

  const { data: invoiceRow } = await supabase
    .from("zra_invoices").select("*").eq("store_id", config.store_id).eq("localid", body.localid).maybeSingle();
  const invoice = (invoiceRow ?? {}) as Record<string, unknown>;

  let customerId = body.customer_id ?? (invoice.customer_id as string | null) ?? null;
  if (customerId) {
    const { data: customer } = await supabase
      .from("zra_customers").select("digitax_id").eq("id", customerId).eq("store_id", config.store_id).maybeSingle();
    const digitaxCustomerId = (customer as { digitax_id?: string | null } | null)?.digitax_id;
    if (digitaxCustomerId) customerId = digitaxCustomerId;
  }

  const ensured = await ensureDigitaxItems(config, supabase, body.lines);
  if (ensured.error) return { status: 400, body: { error: ensured.error } };

  let items: Array<Record<string, unknown>>;
  try {
    items = body.lines.map((line) => {
      const itemId = ensured.ids.get(String(line.plu).trim());
      if (!itemId) throw new Error(`No DigiTax item ID for ${line.plu}`);
      return buildDigitaxSaleItem(line, itemId);
    });
  } catch (e) {
    return { status: 400, body: { error: (e as Error).message } };
  }

  const payload: Record<string, unknown> = {
    trader_invoice_number: body.localid,
    sale_date: todayInLusaka(),
    currency_code: config.currency || "ZMW",
    kind: normalizeSaleKind(body.kind),
    items,
  };
  if (customerId) payload.customer_id = customerId;
  if (body.customer_tpin) payload.customer_tpin = body.customer_tpin;
  if (body.customer_name) payload.customer_name = body.customer_name;
  if (body.customer_phone) payload.customer_phone = body.customer_phone;
  if (body.payment_type_code) payload.payment_type_code = body.payment_type_code;
  if (body.callback_url) payload.callback_url = body.callback_url;
  if (body.exchange_rate != null) payload.exchange_rate = body.exchange_rate;
  if (body.destination_country_code) payload.destination_country_code = body.destination_country_code;
  if (body.lpo_number) payload.lpo_number = body.lpo_number;

  const result = await callDigitax(config, "/sales", "POST", payload, supabase);
  if (result.status >= 200 && result.status < 300) {
    await updateInvoiceFromDigitax(supabase, config.store_id, body.localid, (result.body ?? {}) as Record<string, unknown>);
  }
  return result;
}

async function refreshDigitaxSale(
  config: ZraConfig,
  supabase: ReturnType<typeof createClient>,
  invoice: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const digitaxId = String(invoice.digitax_id ?? "");
  if (!digitaxId) return { status: 400, body: { error: "Invoice has no DigiTax sale ID." } };
  const result = await callDigitax(config, `/sales/${digitaxId}`, "GET", null, supabase);
  if (result.status >= 200 && result.status < 300) {
    await updateInvoiceFromDigitax(supabase, config.store_id, String(invoice.localid ?? ""), (result.body ?? {}) as Record<string, unknown>);
  }
  return result;
}

async function updateInvoiceFromDigitax(
  supabase: ReturnType<typeof createClient>,
  storeId: string,
  localid: string,
  sale: Record<string, unknown>,
): Promise<void> {
  if (!localid) return;
  const rawStatus = sale.status != null ? String(sale.status) : null;
  const fields: Record<string, unknown> = {
    queue_status: rawStatus,
    sale_status: mapSaleStatus(rawStatus),
    processed: mapSaleStatus(rawStatus) === "fiscalised",
  };
  if (typeof sale.id === "string") fields.digitax_id = sale.id;
  if (typeof sale.sale_number === "string") fields.sale_number = sale.sale_number;
  if (typeof sale.receipt_url === "string") fields.receipt_url = sale.receipt_url;
  if (typeof sale.serial_number === "string") fields.serial_number = sale.serial_number;
  if (typeof sale.receipt_number === "number") fields.rcpt_no = sale.receipt_number;
  if (typeof sale.internal_data === "string") fields.intrl_data = sale.internal_data;
  if (typeof sale.receipt_signature === "string") fields.rcpt_sign = sale.receipt_signature;
  if (typeof sale.sdc_id === "string") fields.sdc_id = sale.sdc_id;
  if (sale.sales_tax_summary != null) fields.sales_tax_summary = sale.sales_tax_summary;
  if (typeof sale.kind === "string") fields.kind = sale.kind;
  if (typeof sale.customer_id === "string") fields.customer_id = sale.customer_id;
  if (rawStatus) fields.result_code = rawStatus;
  await supabase.from("zra_invoices").update(fields).eq("store_id", storeId).eq("localid", localid);
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

import { readFileSync } from "node:fs";

/**
 * Backend helpers for the Playwright suite.
 *
 * The tests run against the real Supabase project. Instead of a personal
 * access token (which is tied to one developer's machine), these helpers sign
 * in as the E2E administrator and use the same PostgREST API and edge
 * functions as the application. That keeps verification working anywhere the
 * app can reach Supabase and exercises the same row-level security policies.
 */

export const STORE_ID = "54f24e3d-90ec-4443-9b57-a44073f17769";
export const E2E_EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

interface SupabaseConfig {
  url: string;
  anonKey: string;
}

let cachedConfig: SupabaseConfig | null = null;

function config(): SupabaseConfig {
  if (cachedConfig) return cachedConfig;
  const env: Record<string, string> = {};
  try {
    const text = readFileSync(`${process.cwd()}/.env`, "utf8");
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq > 0) env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  } catch {
    // Fall back to process.env when .env is absent (CI).
  }
  const url = process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are required for E2E backend checks");
  }
  cachedConfig = { url: url.replace(/\/$/, ""), anonKey };
  return cachedConfig;
}

let adminTokenPromise: Promise<string> | null = null;

async function signInAdmin(): Promise<string> {
  const { url, anonKey } = config();
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: E2E_EMAIL, password: E2E_PASSWORD }),
  });
  if (!res.ok) throw new Error(`E2E admin sign-in failed (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("E2E admin sign-in returned no access token");
  return data.access_token;
}

export async function adminToken(): Promise<string> {
  if (!adminTokenPromise) adminTokenPromise = signInAdmin();
  return adminTokenPromise;
}

type FilterValue = string | number | boolean | undefined;

function queryString(params: Record<string, FilterValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.append(key, String(value));
  }
  return search.toString();
}

async function rest<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { body?: unknown; prefer?: string } = {},
): Promise<T> {
  const { url, anonKey } = config();
  const token = await adminToken();
  const headers: Record<string, string> = {
    apikey: anonKey,
    Authorization: `Bearer ${token}`,
  };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.prefer) headers.Prefer = options.prefer;
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (res.status === 401) {
    adminTokenPromise = signInAdmin();
  }
  if (!res.ok) {
    throw new Error(`E2E backend ${method} ${path.split("?")[0]} failed (${res.status}): ${await res.text()}`);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export function inList(values: string[]): string {
  const quoted = values.map((value) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
  return `in.(${quoted.join(",")})`;
}

export function select<T = Record<string, unknown>>(
  table: string,
  params: Record<string, FilterValue>,
): Promise<T[]> {
  return rest<T[]>("GET", `${table}?${queryString(params)}`);
}

export function insertRows<T = Record<string, unknown>>(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
): Promise<T[]> {
  return rest<T[]>("POST", table, { body: rows, prefer: "return=representation" });
}

export function upsertRows<T = Record<string, unknown>>(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
  onConflict: string,
): Promise<T[]> {
  return rest<T[]>("POST", `${table}?${queryString({ on_conflict: onConflict })}`, {
    body: rows,
    prefer: "resolution=merge-duplicates,return=representation",
  });
}

export function updateRows<T = Record<string, unknown>>(
  table: string,
  filters: Record<string, FilterValue>,
  patch: Record<string, unknown>,
): Promise<T[]> {
  return rest<T[]>("PATCH", `${table}?${queryString(filters)}`, {
    body: patch,
    prefer: "return=representation",
  });
}

export function deleteRows(table: string, filters: Record<string, FilterValue>): Promise<void> {
  return rest<void>("DELETE", `${table}?${queryString(filters)}`);
}

async function userManagement<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  action: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const { url, anonKey } = config();
  const token = await adminToken();
  const res = await fetch(`${url}/functions/v1/user-management?action=${action}`, {
    method,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`user-management ${action} failed (${res.status}): ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

interface ManagedUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
}

// ── Products, stock and invoices ────────────────────────────────────────────

/** Deletes products by PLU together with the stock rows the suite creates. */
export async function deleteProductsByPlu(plus: string[]): Promise<void> {
  if (plus.length === 0) return;
  const rows = await select<{ id: string }>("zra_products", {
    select: "id",
    plu: inList(plus),
  });
  const ids = rows.map((row) => row.id);
  if (ids.length > 0) {
    const idFilter = inList(ids);
    await deleteRows("stock_movements", { product_id: idFilter });
    await deleteRows("stock_levels", { product_id: idFilter });
    await deleteRows("stock_adjustments", { product_id: idFilter });
  }
  await deleteRows("zra_products", { plu: inList(plus) });
}

export function findProductByPlu<T = Record<string, unknown>>(
  plu: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("zra_products", { select: columns, plu: `eq.${plu}`, limit: 1 });
}

export async function stockQuantityForProduct(productId: string): Promise<number> {
  const rows = await select<{ quantity: string | number }>("stock_levels", {
    select: "quantity",
    product_id: `eq.${productId}`,
  });
  return rows.reduce((sum, row) => sum + Number(row.quantity), 0);
}

export function listStockMovements<T = { delta: string; reason: string }>(
  productId: string,
  columns = "delta,reason",
  order = "created_at.asc",
  limit?: number,
): Promise<T[]> {
  return select<T>("stock_movements", {
    select: columns,
    product_id: `eq.${productId}`,
    order,
    limit,
  });
}

/** Inserts a product row directly, like an item created on another till. */
export async function seedProduct(input: {
  plu: string;
  name: string;
  sellingIncl?: number;
  costPrice?: number;
  stockQuantity?: number;
}): Promise<string> {
  const rows = await insertRows<{ id: string }>("zra_products", {
    store_id: STORE_ID,
    localid: input.plu,
    plu: input.plu,
    name: input.name,
    type: "singleItem",
    vat_cat: "STANDARD_RATED",
    selling_incl: input.sellingIncl ?? 20,
    department: "E2E",
    archive: false,
    stock_quantity: input.stockQuantity ?? 0,
    cost_price: input.costPrice ?? 10,
    item_status: "PENDING",
  });
  return rows[0]?.id ?? "";
}

export async function deleteProductById(productId: string): Promise<void> {
  if (!productId) return;
  const filter = `eq.${productId}`;
  await deleteRows("stock_movements", { product_id: filter });
  await deleteRows("stock_levels", { product_id: filter });
  await deleteRows("stock_adjustments", { product_id: filter });
  await deleteRows("zra_products", { id: filter });
}

export function listStockAdjustments<
  T = { reason_code: string; quantity_change: string; notes: string | null },
>(productId: string, columns = "reason_code,quantity_change,notes"): Promise<T[]> {
  return select<T>("stock_adjustments", { select: columns, product_id: `eq.${productId}` });
}

export function findInvoicesByLine<T = Record<string, unknown>>(
  description: string,
  columns = "*",
  extra: Record<string, FilterValue> = {},
): Promise<T[]> {
  return select<T>("zra_invoices", {
    select: columns,
    lines: `cs.${JSON.stringify([{ description }])}`,
    ...extra,
    order: "created_at.desc",
    limit: 1,
  });
}

/** Deletes invoices (and their part-payment rows) for a product description. */
export async function deleteInvoicesByLine(description: string): Promise<void> {
  const invoices = await select<{ localid: string }>("zra_invoices", {
    select: "localid",
    lines: `cs.${JSON.stringify([{ description }])}`,
  });
  const localids = invoices.map((row) => row.localid);
  if (localids.length === 0) return;
  await deleteRows("sale_payments", { invoice_localid: inList(localids) });
  await deleteRows("zra_invoices", { localid: inList(localids) });
}

/** Sums the part-payment rows stored for every invoice containing a line. */
export async function sumSalePaymentsForLine(description: string): Promise<number> {
  const invoices = await select<{ localid: string }>("zra_invoices", {
    select: "localid",
    lines: `cs.${JSON.stringify([{ description }])}`,
  });
  const localids = invoices.map((row) => row.localid);
  if (localids.length === 0) return 0;
  const payments = await select<{ amount: string | number }>("sale_payments", {
    select: "amount",
    invoice_localid: inList(localids),
  });
  return payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
}

export async function deleteInvoicesByLocalidPrefix(prefix: string): Promise<void> {
  await deleteRows("zra_invoices", { localid: `like.${prefix}*` });
}

export async function deleteInvoiceByReceiptNo(receiptNo: string): Promise<void> {
  await deleteRows("zra_invoices", { local_receipt_no: `eq.${receiptNo}` });
}

export async function deleteCashByDescriptionPrefix(prefix: string): Promise<void> {
  await deleteRows("cash_transactions", { description: `like.${prefix}*` });
}

export async function deleteCashByDescription(description: string): Promise<void> {
  await deleteRows("cash_transactions", { description: `eq.${description}` });
}

export async function deleteCustomerByName(name: string): Promise<void> {
  await deleteRows("customers", { name: `eq.${name}` });
}

export function findCustomerByName<T = Record<string, unknown>>(
  name: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("customers", { select: columns, name: `eq.${name}`, limit: 1 });
}

export interface SeedInvoice {
  store_id?: string;
  localid: string;
  tpin?: string;
  user_name?: string;
  lines?: unknown[];
  tot_amt: number;
  payments: unknown[];
  refund?: boolean;
  created_at: string;
  [key: string]: unknown;
}

export async function insertInvoice(invoice: SeedInvoice): Promise<void> {
  await insertRows("zra_invoices", { store_id: STORE_ID, tpin: "", user_name: "E2E Run", ...invoice });
}

export async function insertCashTransaction(row: {
  store_id?: string;
  type: string;
  amount: number;
  category?: string;
  description: string;
  created_at: string;
}): Promise<void> {
  await insertRows("cash_transactions", { store_id: STORE_ID, category: "float", ...row });
}

// ── Settings ────────────────────────────────────────────────────────────────

export async function setBusinessMode(mode: string): Promise<void> {
  await updateRows(
    "other_settings",
    { store_id: `eq.${STORE_ID}` },
    { business_mode: mode, updated_at: new Date().toISOString() },
  );
}

export function findOtherSettings<T = Record<string, unknown>>(columns = "*"): Promise<T[]> {
  return select<T>("other_settings", { select: columns, store_id: `eq.${STORE_ID}`, limit: 1 });
}

// ── Role permissions ────────────────────────────────────────────────────────

export async function deleteRolePermissions(role: string): Promise<void> {
  await deleteRows("role_permissions", { store_id: `eq.${STORE_ID}`, role: `eq.${role}` });
}

export async function setRolePermission(
  role: string,
  functionId: number,
  functionValue: number,
): Promise<void> {
  await upsertRows(
    "role_permissions",
    {
      store_id: STORE_ID,
      role,
      function_id: functionId,
      function_value: functionValue,
      updated_at: new Date().toISOString(),
    },
    "store_id,role,function_id",
  );
}

export async function findRolePermission(
  role: string,
  functionId: number,
): Promise<number | null> {
  const rows = await select<{ function_value: number }>("role_permissions", {
    select: "function_value",
    store_id: `eq.${STORE_ID}`,
    role: `eq.${role}`,
    function_id: `eq.${functionId}`,
    limit: 1,
  });
  return rows[0] ? Number(rows[0].function_value) : null;
}

// ── Users ───────────────────────────────────────────────────────────────────

export async function findManagedUser(email: string): Promise<ManagedUser | null> {
  const users = await userManagement<ManagedUser[]>("GET", "list");
  return users.find((user) => user.email.toLowerCase() === email.toLowerCase()) ?? null;
}

/** Creates or reactivates a store user through the app's user-management function. */
export async function ensureStoreUser(input: {
  email: string;
  password: string;
  fullName: string;
  role: "admin" | "manager" | "cashier" | "viewer";
}): Promise<ManagedUser> {
  const existing = await findManagedUser(input.email);
  if (existing) {
    await userManagement("PUT", "update", {
      id: existing.id,
      full_name: input.fullName,
      role: input.role,
      is_active: true,
    });
  } else {
    await userManagement("POST", "create", {
      email: input.email,
      password: input.password,
      full_name: input.fullName,
      role: input.role,
    });
  }
  const user = await findManagedUser(input.email);
  if (!user) throw new Error(`could not create E2E user ${input.email}`);
  return user;
}

export async function deleteManagedUser(email: string): Promise<void> {
  const existing = await findManagedUser(email);
  if (existing) await userManagement("DELETE", "delete", { id: existing.id });
}

// ── Purchase orders and restaurant orders ───────────────────────────────────

export async function deletePurchaseOrdersByNotes(notes: string): Promise<void> {
  const orders = await select<{ id: string }>("purchase_orders", {
    select: "id",
    notes: `eq.${notes}`,
  });
  const ids = orders.map((row) => row.id);
  if (ids.length > 0) {
    await deleteRows("purchase_order_items", { purchase_order_id: inList(ids) });
  }
  await deleteRows("purchase_orders", { notes: `eq.${notes}` });
}

export function findPurchaseOrder<T = Record<string, unknown>>(
  poNumber: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("purchase_orders", { select: columns, po_number: `eq.${poNumber}`, limit: 1 });
}

export function findPurchaseOrderItems<T = Record<string, unknown>>(
  purchaseOrderId: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("purchase_order_items", {
    select: columns,
    purchase_order_id: `eq.${purchaseOrderId}`,
  });
}

export async function cleanupRestaurantOrders(orderNumbers: string[]): Promise<void> {
  if (orderNumbers.length === 0) return;
  const orders = await select<{ id: string; invoice_id: string | null }>("restaurant_orders", {
    select: "id,invoice_id",
    order_number: inList(orderNumbers),
  });
  const orderIds = orders.map((row) => row.id);
  const invoiceIds = orders.map((row) => row.invoice_id).filter((id): id is string => Boolean(id));
  if (invoiceIds.length > 0) {
    await deleteRows("sale_payments", { invoice_id: inList(invoiceIds) });
    await deleteRows("zra_invoices", { id: inList(invoiceIds) });
  }
  if (orderIds.length > 0) {
    await deleteRows("restaurant_order_items", { order_id: inList(orderIds) });
  }
  await deleteRows("restaurant_orders", { order_number: inList(orderNumbers) });
}

export function findRestaurantOrder<T = Record<string, unknown>>(
  orderNumber: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("restaurant_orders", { select: columns, order_number: `eq.${orderNumber}`, limit: 1 });
}

export function findRestaurantOrderItems<T = Record<string, unknown>>(
  orderId: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("restaurant_order_items", { select: columns, order_id: `eq.${orderId}` });
}

export function findInvoiceById<T = Record<string, unknown>>(
  id: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("zra_invoices", { select: columns, id: `eq.${id}`, limit: 1 });
}

// ── Shift closures ──────────────────────────────────────────────────────────

export async function deleteShiftClosures(days: string[]): Promise<void> {
  if (days.length === 0) return;
  await deleteRows("shift_closures", { shift_date: inList(days) });
}

export function findShiftClosures<T = Record<string, unknown>>(
  day: string,
  columns = "*",
): Promise<T[]> {
  return select<T>("shift_closures", { select: columns, shift_date: `eq.${day}` });
}

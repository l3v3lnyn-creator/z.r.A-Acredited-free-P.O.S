import Dexie, { type Table } from "dexie";
import type { OutboxEntity } from "./sync/entities";
import type {
  ZraProduct,
  InventoryLocation,
  MenuCategory,
  MenuItem,
  RestaurantTable,
  RestaurantOrder,
  OrderItem,
  ZraInvoice,
  CashTransaction,
  AdjustmentReasonCode,
  PurchaseOrder,
  PurchaseOrderItem,
} from "./types";

export type SyncState = "pending" | "synced" | "failed" | "conflict";

export interface LocalProduct extends ZraProduct {
  store_id: string;
}

export interface LocalStockLevel {
  id?: string;
  store_id: string;
  product_id: string;
  location_id: string;
  quantity: number;
  updated_at: string;
}

/** One row of a Settings list table (groups, displays, courses, methods). */
export interface LocalListRow {
  [key: string]: unknown;
  id: string;
  store_id: string;
  updated_at: string;
  created_at?: string;
  name?: string;
  active?: boolean;
  sort_order?: number;
  ip?: string;
  courses?: string[];
  prep_time?: number;
  min_qty?: boolean;
  max_qty?: boolean;
  type?: number;
  open_drawer?: boolean;
  is_default?: boolean;
}

/** Cache wrapper so every list table can share one Dexie store. */
export interface LocalListRecord {
  /** `${table}:${row.id}` — a single primary key across all list tables. */
  id: string;
  table: string;
  store_id: string;
  updated_at: string;
  data: LocalListRow;
}

export interface LocalStockAdjustment {
  id: string;
  store_id: string;
  product_id: string;
  location_id: string | null;
  quantity_change: number;
  resulting_quantity: number | null;
  reason_code: AdjustmentReasonCode;
  notes: string | null;
  reference: string | null;
  created_at: string;
}

export interface LocalPurchaseOrder extends PurchaseOrder {
  store_id: string;
}

export interface LocalPurchaseOrderItem extends PurchaseOrderItem {
  store_id: string;
  updated_at: string;
}

export interface LocalLocation extends InventoryLocation {
  store_id: string;
}

/** One user's "all locations" flag. Missing row means all (legacy default). */
export interface LocalLocationAccessSetting {
  id: string;
  store_id: string;
  user_id: string;
  all_locations: boolean;
  created_at: string;
  updated_at: string;
}

/** One explicit location assignment for a user. */
export interface LocalLocationAccessRow {
  id: string;
  store_id: string;
  user_id: string;
  location_id: string;
  created_at: string;
  updated_at: string;
}

/** One role's bitmask for one function (see src/lib/permissions.ts). */
export interface LocalRolePermission {
  id: string;
  store_id: string;
  role: string;
  function_id: number;
  function_value: number;
  created_at: string;
  updated_at: string;
}

/** Cached store member used by the Users screen while offline. */
export interface LocalStoreUser {
  id: string;
  store_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LocalMenuCategory extends MenuCategory {
  store_id: string;
}

export interface LocalMenuItem extends MenuItem {
  store_id: string;
}

export interface LocalDepartment {
  id: string;
  store_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface LocalTable extends RestaurantTable {
  store_id: string;
}

export interface LocalOrderItem extends OrderItem {
  store_id: string;
  deleted_at?: string | null;
}

export interface LocalRestaurantOrder extends RestaurantOrder {
  store_id: string;
  sync_state?: SyncState;
  deleted_at?: string | null;
}

export interface LocalCustomer {
  id: string;
  store_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  balance: number;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface LocalInvoice extends Partial<Omit<ZraInvoice, "id" | "localid">> {
  id: string;
  store_id: string;
  localid: string;
  sync_state: SyncState;
  local_receipt_no?: string | null;
  receipt_note?: string | null;
  device_id?: string | null;
  pos_customer_id?: string | null;
  customer_name?: string | null;
  deleted_at?: string | null;
  updated_at?: string | null;
  zra_attempts?: number;
  zra_last_error?: string | null;
}

export interface LocalCashTransaction extends CashTransaction {
  store_id: string;
}

export interface LocalSetting {
  key: string;
  store_id: string;
  value: unknown;
  updated_at: string;
}

export interface LocalMember {
  store_id: string;
  user_id: string;
  role: string;
  is_active: boolean;
}

/** A cart parked on this till so the cashier can serve the next customer. */
export interface HeldCart {
  id: string;
  store_id: string;
  location_id: string | null;
  label: string;
  created_at: number;
  lines: Array<{ product: ZraProduct; qty: number }>;
}

/** A drawer count and the shift it closes, kept locally until it syncs. */
export interface LocalShiftClosure {
  id: string;
  store_id: string;
  location_id: string | null;
  cashier_name: string;
  shift_date: string;
  opened_at: string;
  closed_at: string;
  opening_float: number;
  cash_sales: number;
  pay_in: number;
  pay_out: number;
  expenses: number;
  expected_cash: number;
  counted_cash: number;
  variance: number;
  note: string | null;
  sync_state: SyncState;
  updated_at: string;
}

// ── Accounting ───────────────────────────────────────────────────────────────

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";
export type AccountClass =
  | "current_asset"
  | "fixed_asset"
  | "other_asset"
  | "current_liability"
  | "long_term_liability"
  | "equity"
  | "revenue"
  | "other_income"
  | "cost_of_sales"
  | "operating_expense"
  | "other_expense";

export interface LocalAccount {
  id: string;
  store_id: string;
  code: string;
  name: string;
  type: AccountType;
  class: AccountClass;
  description: string | null;
  is_active: boolean;
  system: boolean;
  created_at: string;
  updated_at: string;
}

export type JournalSource =
  | "manual"
  | "opening"
  | "sale"
  | "refund"
  | "payment"
  | "purchase"
  | "expense"
  | "payroll"
  | "adjustment";

export interface LocalJournalEntry {
  id: string;
  store_id: string;
  entry_no: number;
  date: string;
  memo: string;
  reference: string | null;
  source: JournalSource;
  source_id: string | null;
  status: "posted" | "void";
  created_at: string;
  updated_at: string;
}

export interface LocalJournalLine {
  id: string;
  store_id: string;
  entry_id: string;
  account_id: string;
  account_code: string;
  account_name: string;
  debit: number;
  credit: number;
  memo: string | null;
}

export interface LocalEmployee {
  id: string;
  store_id: string;
  employee_no: string;
  full_name: string;
  position: string;
  department: string | null;
  nrc: string | null;
  tpin: string | null;
  napsa_no: string | null;
  nhima_no: string | null;
  bank_name: string | null;
  bank_account: string | null;
  gross_salary: number;
  allowances: number;
  is_active: boolean;
  start_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface PayrollLine {
  employee_id: string;
  employee_no: string;
  full_name: string;
  gross: number;
  allowances: number;
  taxable: number;
  paye: number;
  napsa_employee: number;
  nhima_employee: number;
  other_deductions: number;
  total_deductions: number;
  net: number;
  napsa_employer: number;
  nhima_employer: number;
}

export interface LocalPayrollRun {
  id: string;
  store_id: string;
  period: string; // YYYY-MM
  pay_date: string;
  status: "draft" | "posted";
  lines: PayrollLine[];
  gross_total: number;
  deductions_total: number;
  net_total: number;
  employer_total: number;
  journal_entry_id: string | null;
  created_at: string;
  updated_at: string;
}

export { OUTBOX_ENTITIES, type OutboxEntity } from "./sync/entities";

export interface OutboxOp {
  op_id: string;
  store_id: string;
  entity: OutboxEntity;
  entity_id: string;
  op: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  base_updated_at: string | null;
  depends_on: string[];
  status: "pending" | "inflight" | "done" | "failed" | "conflict";
  attempts: number;
  next_attempt_at: number;
  last_error: string | null;
  created_at: number;
  device_id: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface ConflictRow {
  id: string;
  store_id: string;
  entity: string;
  entity_id: string;
  local: unknown;
  server: unknown;
  reason: string;
  created_at: number;
  resolved_at: number | null;
}

export interface TombstoneRow {
  key: string;
  store_id: string;
  entity: string;
  entity_id: string;
  deleted_at: string;
}

/** Actions worth attributing to a person on a shared till. */
export type AuditAction =
  | "sale.void"
  | "sale.refund"
  | "sale.payment"
  | "sale.discount"
  | "stock.adjust"
  | "stock.take"
  | "shift.close"
  | "purchase.create"
  | "purchase.receive"
  | "supplier.create"
  | "supplier.update"
  | "supplier.delete"
  | "user.create"
  | "user.update"
  | "user.password_reset"
  | "user.permissions"
  | "backup.export"
  | "backup.restore";

export interface LocalAuditEvent {
  id: string;
  store_id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: AuditAction;
  entity: string;
  entity_id: string | null;
  summary: string;
  details: string | null;
  created_at: string;
}

export interface LocalSupplier {
  id: string;
  store_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type StockTakeStatus = "open" | "posted";

export interface LocalStockTake {
  id: string;
  store_id: string;
  location_id: string | null;
  reference: string;
  status: StockTakeStatus;
  note: string | null;
  started_at: string;
  posted_at: string | null;
  updated_at: string;
}

export interface LocalStockTakeLine {
  id: string;
  store_id: string;
  stock_take_id: string;
  product_id: string;
  product_name: string;
  system_qty: number;
  counted_qty: number | null;
  variance: number;
  updated_at: string;
}

// NOTE: Dexie reserves the property name `tables`, so the restaurant-table
// store is exposed as `restaurant_tables` (IndexedDB store name "rtables").
export class PosDatabase extends Dexie {
  products!: Table<LocalProduct, string>;
  stock_levels!: Table<LocalStockLevel, string>;
  stock_adjustments!: Table<LocalStockAdjustment, string>;
  purchase_orders!: Table<LocalPurchaseOrder, string>;
  purchase_order_items!: Table<LocalPurchaseOrderItem, string>;
  locations!: Table<LocalLocation, string>;
  location_access_settings!: Table<LocalLocationAccessSetting, string>;
  location_access!: Table<LocalLocationAccessRow, string>;
  store_users!: Table<LocalStoreUser, string>;
  role_permissions!: Table<LocalRolePermission, string>;
  menu_categories!: Table<LocalMenuCategory, string>;
  menu_items!: Table<LocalMenuItem, string>;
  departments!: Table<LocalDepartment, string>;
  restaurant_tables!: Table<LocalTable, string>;
  restaurant_orders!: Table<LocalRestaurantOrder, string>;
  restaurant_order_items!: Table<LocalOrderItem, string>;
  customers!: Table<LocalCustomer, string>;
  invoices!: Table<LocalInvoice, string>;
  cash_transactions!: Table<LocalCashTransaction, string>;
  settings_lists!: Table<LocalListRecord, string>;
  settings!: Table<LocalSetting, string>;
  members!: Table<LocalMember, string>;
  outbox!: Table<OutboxOp, string>;
  meta!: Table<MetaRow, string>;
  conflicts!: Table<ConflictRow, string>;
  tombstones!: Table<TombstoneRow, string>;
  accounts!: Table<LocalAccount, string>;
  journal_entries!: Table<LocalJournalEntry, string>;
  journal_lines!: Table<LocalJournalLine, string>;
  employees!: Table<LocalEmployee, string>;
  payroll_runs!: Table<LocalPayrollRun, string>;
  held_carts!: Table<HeldCart, string>;
  shift_closures!: Table<LocalShiftClosure, string>;
  audit_events!: Table<LocalAuditEvent, string>;
  suppliers!: Table<LocalSupplier, string>;
  stock_takes!: Table<LocalStockTake, string>;
  stock_take_lines!: Table<LocalStockTakeLine, string>;

  constructor() {
    super("lusaka-pos");
    this.version(1).stores({
      products: "id, store_id, plu, department, updated_at",
      stock_levels: "id, store_id, product_id, location_id, [product_id+location_id]",
      locations: "id, store_id",
      menu_categories: "id, store_id, sort_order",
      menu_items: "id, store_id, category_id, sort_order",
      restaurant_tables: "id, store_id, table_number",
      customers: "id, store_id, phone, name, updated_at",
      invoices: "id, localid, store_id, created_at, sync_state, payment_status, [store_id+localid]",
      cash_transactions: "id, store_id, created_at",
      settings: "[store_id+key], store_id, key",
      members: "[store_id+user_id], store_id, user_id",
      outbox: "op_id, store_id, entity, status, next_attempt_at, created_at",
      meta: "key",
      conflicts: "id, store_id, entity, entity_id, resolved_at",
      tombstones: "key, store_id, entity, entity_id",
    });
    this.version(2).stores({
      accounts: "id, store_id, code, type, class, is_active, [store_id+code]",
      journal_entries: "id, store_id, date, source, source_id, status, entry_no",
      journal_lines: "id, store_id, entry_id, account_id, account_code",
      employees: "id, store_id, employee_no, is_active",
      payroll_runs: "id, store_id, period, status",
    });
    // The sync engine queries the outbox by (store, status) on every tick.
    this.version(3).stores({
      outbox: "op_id, store_id, entity, status, next_attempt_at, created_at, [store_id+status]",
    });
    // Restaurant orders and their lines are now first-class offline records.
    this.version(4).stores({
      restaurant_orders: "id, store_id, table_id, status, created_at, updated_at, [store_id+status]",
      restaurant_order_items: "id, store_id, order_id, status, product_id, [order_id+status]",
    });
    // Departments join the catalogue so products can be edited offline.
    this.version(5).stores({
      departments: "id, store_id, name, updated_at",
    });
    // Adjustment history is cached so the Movements tab works offline too.
    this.version(6).stores({
      stock_adjustments: "id, store_id, product_id, location_id, created_at",
    });
    // Settings list tables (groups, displays, courses, methods) share a cache.
    this.version(7).stores({
      settings_lists: "id, store_id, table, [store_id+table]",
    });
    // Purchase orders can be created and received with no network.
    this.version(8).stores({
      purchase_orders: "id, store_id, status, created_at, updated_at",
      purchase_order_items: "id, store_id, purchase_order_id, product_id, updated_at",
    });
    // Per-user location access, cached so a cashier keeps the restriction offline.
    this.version(9).stores({
      location_access_settings: "id, store_id, user_id, [store_id+user_id]",
      location_access: "id, store_id, user_id, location_id, [store_id+user_id]",
      store_users: "id, store_id, user_id, email, [store_id+user_id]",
    });
    // WnO-style role permissions, cached so access rules work offline.
    this.version(10).stores({
      role_permissions: "id, store_id, role, function_id, [store_id+role]",
    });
    // Carts parked on this till, so a cashier can serve the next customer.
    this.version(11).stores({
      held_carts: "id, store_id, location_id, created_at, [store_id+location_id]",
    });
    // Drawer counts, kept so a shift can be closed with no network.
    this.version(12).stores({
      shift_closures: "id, store_id, shift_date, [store_id+shift_date]",
    });
    // A local, attributable record of sensitive actions on a shared till.
    this.version(13).stores({
      audit_events: "id, store_id, created_at, action, entity, [store_id+created_at]",
    });
    // Supplier directory kept on the till so POs work with no network.
    this.version(14).stores({
      suppliers: "id, store_id, name, is_active, [store_id+name]",
    });
    // Counted stock sessions and their variance lines.
    this.version(15).stores({
      stock_takes: "id, store_id, location_id, status, started_at, [store_id+started_at]",
      stock_take_lines: "id, store_id, stock_take_id, product_id, [stock_take_id+product_id]",
    });
    // Stock lookups are keyed by store+product+location on the sale hot path.
    this.version(16).stores({
      stock_levels:
        "id, store_id, product_id, location_id, [product_id+location_id], [store_id+product_id+location_id]",
    });
  }
}

export const db = new PosDatabase();

let openPromise: Promise<PosDatabase> | null = null;

export function openDb(): Promise<PosDatabase> {
  if (!openPromise) {
    openPromise = (async () => {
      await db.open();
      try {
        if (navigator.storage?.persist) await navigator.storage.persist();
      } catch {
        /* not fatal */
      }
      return db;
    })();
  }
  return openPromise;
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export async function pendingOpCount(storeId: string): Promise<number> {
  return db.outbox.where({ store_id: storeId }).filter((o) => o.status !== "done").count();
}

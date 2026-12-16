import { db, newId, type LocalRolePermission } from "./db";
import { getDeviceId } from "./device";
import { supabase } from "./supabase";
import { makeOp, enqueueOp } from "./sync/queue";
import { noteLocalWrite } from "./sync/engine";
import type { Role } from "../hooks/useAuth";

/**
 * Role permissions, modelled on the WnO POS "Role Permission" module.
 *
 * WnO groups privileges into *functions* (Dine In, Inventory, Receipt, ...).
 * Each function owns a bitmask (`function_value`); every privilege is one bit.
 * A role stores one row per function, and a user inherits their role's masks.
 *
 * We keep that shape so the mapping is direct, but the functions describe the
 * Lusaka POS screens instead of WnO's restaurant-only ones. A function is also
 * the unit of tab visibility: a role can open the tab when its "view" bit is
 * set (bit 1 for every function in this catalogue).
 */

export type PermissionTab =
  | "register"
  | "products"
  | "inventory"
  | "tables"
  | "kitchen"
  | "sales"
  | "dashboard"
  | "management"
  | "compliance"
  | "users"
  | "settings";

export interface Privilege {
  /** Single bit value: 1, 2, 4, 8 ... */
  bit: number;
  /** Stable machine key used by callers. */
  key: string;
  label: string;
}

export interface PermissionFunction {
  id: number;
  key: string;
  label: string;
  description: string;
  /** The app tab this function controls, if any. */
  tab?: PermissionTab;
  privileges: Privilege[];
}

export const ROLES: Role[] = ["admin", "manager", "cashier", "viewer"];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  manager: "Manager",
  cashier: "Cashier",
  viewer: "Viewer",
};

/**
 * Lusaka functions and privileges. IDs start at 2001 so they can never be
 * confused with WnO's 1001..1030 ids in a mapping table.
 */
export const PERMISSION_FUNCTIONS: PermissionFunction[] = [
  {
    id: 2001,
    key: "register",
    label: "Register / Orders",
    description: "Taking orders, taking payment and printing at the till.",
    tab: "register",
    privileges: [
      { bit: 1, key: "sell", label: "New sale / take order" },
      { bit: 2, key: "void", label: "Void sale" },
      { bit: 4, key: "discount", label: "Discount sale" },
      { bit: 8, key: "refund", label: "Refund" },
      { bit: 16, key: "price", label: "Modify item price" },
      { bit: 32, key: "hold", label: "Hold / resume order" },
      { bit: 64, key: "pay", label: "Take payment" },
      { bit: 128, key: "print", label: "Print receipt" },
      { bit: 256, key: "drawer", label: "Open cash drawer" },
    ],
  },
  {
    id: 2002,
    key: "products",
    label: "Products / Menu",
    description: "Product and menu catalogue management.",
    tab: "products",
    privileges: [
      { bit: 1, key: "view", label: "View catalogue" },
      { bit: 2, key: "edit", label: "Add / edit items" },
      { bit: 4, key: "delete", label: "Delete items" },
      { bit: 8, key: "import", label: "Import / export" },
    ],
  },
  {
    id: 2003,
    key: "inventory",
    label: "Inventory",
    description: "Stock levels, adjustments, counts and purchase orders.",
    tab: "inventory",
    privileges: [
      { bit: 1, key: "view", label: "View inventory" },
      { bit: 2, key: "adjust", label: "Adjust stock" },
      { bit: 4, key: "count", label: "Count stock" },
      { bit: 8, key: "purchase", label: "Create purchase order" },
      { bit: 16, key: "receive", label: "Receive purchase order" },
      { bit: 32, key: "locations", label: "Manage locations" },
    ],
  },
  {
    id: 2004,
    key: "tables",
    label: "Tables / Floor",
    description: "Restaurant tables and hospitality floor.",
    tab: "tables",
    privileges: [
      { bit: 1, key: "view", label: "View floor" },
      { bit: 2, key: "edit", label: "Add / edit tables" },
    ],
  },
  {
    id: 2005,
    key: "kitchen",
    label: "Kitchen",
    description: "Kitchen display and order preparation.",
    tab: "kitchen",
    privileges: [
      { bit: 1, key: "view", label: "View kitchen" },
      { bit: 2, key: "update", label: "Update order status" },
      { bit: 4, key: "prioritize", label: "Prioritise orders" },
    ],
  },
  {
    id: 2006,
    key: "sales",
    label: "Sales / Receipts",
    description: "Sales history, receipts and invoice actions.",
    tab: "sales",
    privileges: [
      { bit: 1, key: "view", label: "View sales" },
      { bit: 2, key: "delete", label: "Delete sale" },
      { bit: 4, key: "markPaid", label: "Mark as paid" },
      { bit: 8, key: "refund", label: "Refund" },
      { bit: 16, key: "export", label: "Export" },
      { bit: 32, key: "totals", label: "View totals" },
    ],
  },
  {
    id: 2007,
    key: "dashboard",
    label: "Dashboard",
    description: "Business overview and performance.",
    tab: "dashboard",
    privileges: [
      { bit: 1, key: "view", label: "View dashboard" },
      { bit: 2, key: "profit", label: "View profit" },
    ],
  },
  {
    id: 2008,
    key: "management",
    label: "Management / Reports",
    description: "Reports, end of day and exports.",
    tab: "management",
    privileges: [
      { bit: 1, key: "view", label: "View reports" },
      { bit: 2, key: "export", label: "Export reports" },
      { bit: 4, key: "eod", label: "Perform end of day" },
    ],
  },
  {
    id: 2009,
    key: "compliance",
    label: "Compliance",
    description: "ZRA Smart Invoice compliance and submission.",
    tab: "compliance",
    privileges: [
      { bit: 1, key: "view", label: "View compliance" },
      { bit: 2, key: "submit", label: "Submit / fiscalise" },
      { bit: 4, key: "export", label: "Export" },
    ],
  },
  {
    id: 2010,
    key: "users",
    label: "Users",
    description: "Staff accounts, roles and location access.",
    tab: "users",
    privileges: [
      { bit: 1, key: "view", label: "View users" },
      { bit: 2, key: "edit", label: "Add / edit users" },
      { bit: 4, key: "remove", label: "Remove users" },
      { bit: 8, key: "locations", label: "Assign locations" },
      { bit: 16, key: "roles", label: "Manage role permissions" },
    ],
  },
  {
    id: 2011,
    key: "settings",
    label: "Settings",
    description: "Store, printer, ZRA and app settings.",
    tab: "settings",
    privileges: [
      { bit: 1, key: "view", label: "View settings" },
      { bit: 2, key: "edit", label: "Edit settings" },
    ],
  },
  {
    id: 2012,
    key: "cash",
    label: "Cash",
    description: "Cash drawer movements, expenses and close out.",
    privileges: [
      { bit: 1, key: "view", label: "View cash" },
      { bit: 2, key: "payin", label: "Pay in" },
      { bit: 4, key: "payout", label: "Pay out" },
      { bit: 8, key: "expense", label: "Record expense" },
      { bit: 16, key: "close", label: "Close out" },
    ],
  },
  {
    id: 2013,
    key: "accounting",
    label: "Accounting",
    description: "Chart of accounts, journals and postings.",
    privileges: [
      { bit: 1, key: "view", label: "View accounting" },
      { bit: 2, key: "post", label: "Post journals" },
    ],
  },
  {
    id: 2014,
    key: "payroll",
    label: "Payroll",
    description: "Employees, payroll runs and payslips.",
    privileges: [
      { bit: 1, key: "view", label: "View payroll" },
      { bit: 2, key: "run", label: "Run payroll" },
    ],
  },
];

export const FUNCTION_BY_ID = new Map(PERMISSION_FUNCTIONS.map((fn) => [fn.id, fn]));
export const FUNCTION_BY_KEY = new Map(PERMISSION_FUNCTIONS.map((fn) => [fn.key, fn]));
export const FUNCTION_BY_TAB = new Map(
  PERMISSION_FUNCTIONS.filter((fn) => fn.tab).map((fn) => [fn.tab as PermissionTab, fn]),
);

/** function id -> bitmask, for one role. */
export type FunctionMasks = Record<number, number>;
export type RolePermissions = Record<Role, FunctionMasks>;

export function allMask(fn: PermissionFunction): number {
  return fn.privileges.reduce((mask, privilege) => mask | privilege.bit, 0);
}

function maskForKeys(fn: PermissionFunction, keys: string[]): number {
  return fn.privileges
    .filter((privilege) => keys.includes(privilege.key))
    .reduce((mask, privilege) => mask | privilege.bit, 0);
}

function emptyMasks(): FunctionMasks {
  return Object.fromEntries(PERMISSION_FUNCTIONS.map((fn) => [fn.id, 0])) as FunctionMasks;
}

function buildDefaults(): RolePermissions {
  const admin = emptyMasks();
  const manager = emptyMasks();
  const cashier = emptyMasks();
  const viewer = emptyMasks();

  for (const fn of PERMISSION_FUNCTIONS) {
    admin[fn.id] = allMask(fn);
  }

  const set = (target: FunctionMasks, key: string, keys: string[]) => {
    const fn = FUNCTION_BY_KEY.get(key);
    if (fn) target[fn.id] = maskForKeys(fn, keys);
  };

  set(manager, "register", ["sell", "void", "discount", "refund", "price", "hold", "pay", "print", "drawer"]);
  set(manager, "products", ["view", "edit", "delete", "import"]);
  set(manager, "inventory", ["view", "adjust", "count", "purchase", "receive", "locations"]);
  set(manager, "tables", ["view", "edit"]);
  set(manager, "kitchen", ["view", "update", "prioritize"]);
  set(manager, "sales", ["view", "markPaid", "refund", "export", "totals"]);
  set(manager, "dashboard", ["view", "profit"]);
  set(manager, "management", ["view", "export", "eod"]);
  set(manager, "compliance", ["view", "submit", "export"]);
  set(manager, "cash", ["view", "payin", "payout", "expense", "close"]);
  set(manager, "accounting", ["view", "post"]);
  set(manager, "payroll", ["view", "run"]);

  set(cashier, "register", ["sell", "hold", "pay", "print", "drawer"]);
  set(cashier, "kitchen", ["view", "update"]);
  set(cashier, "sales", ["view", "totals"]);

  set(viewer, "dashboard", ["view"]);

  return { admin, manager, cashier, viewer };
}

export const DEFAULT_ROLE_PERMISSIONS: RolePermissions = buildDefaults();

export function cloneDefaults(): RolePermissions {
  const out = {} as RolePermissions;
  for (const role of ROLES) {
    out[role] = { ...DEFAULT_ROLE_PERMISSIONS[role] };
  }
  return out;
}

export function isRole(value: unknown): value is Role {
  return value === "admin" || value === "manager" || value === "cashier" || value === "viewer";
}

export function maskHas(mask: number | undefined, bit: number): boolean {
  return ((mask ?? 0) & bit) !== 0;
}

export function hasPrivilege(
  permissions: RolePermissions,
  role: Role,
  functionKey: string,
  privilegeKey: string,
): boolean {
  const fn = FUNCTION_BY_KEY.get(functionKey);
  if (!fn) return false;
  const privilege = fn.privileges.find((p) => p.key === privilegeKey);
  if (!privilege) return false;
  return maskHas(permissions[role]?.[fn.id], privilege.bit);
}

export function canViewTab(
  permissions: RolePermissions,
  role: Role,
  tab: PermissionTab,
): boolean {
  const fn = FUNCTION_BY_TAB.get(tab);
  if (!fn) return true;
  // Bit 1 is the "view"/entry privilege for every function.
  return maskHas(permissions[role]?.[fn.id], 1);
}

// ── Local-first storage ──────────────────────────────────────────────────────

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function rowKey(storeId: string, role: Role, functionId: number): string {
  return `${storeId}:${role}:${functionId}`;
}

/** Merge cached rows over the defaults. Missing rows fall back to defaults. */
export async function readRolePermissions(storeId: string): Promise<RolePermissions> {
  const result = cloneDefaults();
  const rows = await db.role_permissions.where({ store_id: storeId }).toArray();
  for (const row of rows) {
    if (!isRole(row.role)) continue;
    const fn = FUNCTION_BY_ID.get(Number(row.function_id));
    if (!fn) continue;
    result[row.role][fn.id] = Number(row.function_value) || 0;
  }
  // Admin is the recovery role: it always keeps full access so a bad edit can
  // never lock the store out of Users or Settings.
  for (const fn of PERMISSION_FUNCTIONS) result.admin[fn.id] = allMask(fn);
  return result;
}

async function pendingRoleFunctions(storeId: string): Promise<Set<string>> {
  const ops = await db.outbox.where({ store_id: storeId }).filter((op) => op.entity === "role_permission").toArray();
  return new Set(
    ops
      .filter((op) => op.status !== "done" && op.status !== "conflict")
      .map((op) => {
        const payload = op.payload as Record<string, unknown>;
        return rowKey(storeId, String(payload.role) as Role, Number(payload.function_id));
      }),
  );
}

/**
 * Pull the store's role permissions into Dexie. Rows with a queued local edit
 * keep their local value, so an offline change is never overwritten by a pull.
 */
export async function refreshRolePermissions(storeId: string): Promise<RolePermissions> {
  // Callers can run before the active store is known (startup, login screen).
  // Never query PostgREST with an empty UUID filter.
  if (!storeId) return readRolePermissions(storeId);
  if (!isOnline()) return readRolePermissions(storeId);

  const { data, error } = await supabase
    .from("role_permissions")
    .select("id, store_id, role, function_id, function_value, created_at, updated_at")
    .eq("store_id", storeId);

  if (error) return readRolePermissions(storeId);

  const pending = await pendingRoleFunctions(storeId);
  const rows = (data ?? []) as LocalRolePermission[];
  for (const row of rows) {
    if (!isRole(row.role)) continue;
    const key = rowKey(storeId, row.role, Number(row.function_id));
    if (pending.has(key)) continue;
    // Drop any local-only copy of the same rule before storing the server row.
    await db.role_permissions
      .where({ store_id: storeId, role: row.role })
      .filter((local) => Number(local.function_id) === Number(row.function_id))
      .delete();
    await db.role_permissions.put({ ...row, store_id: storeId, function_value: Number(row.function_value) || 0 });
  }
  return readRolePermissions(storeId);
}

/**
 * Save every function mask for one role. Writes Dexie first and queues one
 * `role_permission` op per function, so the change survives offline and syncs
 * when the till reconnects.
 */
export async function saveRolePermissions(
  storeId: string,
  role: Role,
  masks: FunctionMasks,
): Promise<void> {
  const now = new Date().toISOString();
  const effective: FunctionMasks = { ...masks };
  if (role === "admin") {
    for (const fn of PERMISSION_FUNCTIONS) effective[fn.id] = allMask(fn);
  }

  for (const fn of PERMISSION_FUNCTIONS) {
    const existing = await db.role_permissions
      .where({ store_id: storeId, role })
      .filter((row) => Number(row.function_id) === fn.id)
      .first();

    const row: LocalRolePermission = {
      id: existing?.id ?? newId(),
      store_id: storeId,
      role,
      function_id: fn.id,
      function_value: Number(effective[fn.id] ?? 0),
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };

    await db.role_permissions.put(row);
    await enqueueOp(
      makeOp({
        storeId,
        deviceId: getDeviceId(),
        entity: "role_permission",
        entityId: row.id,
        op: existing ? "update" : "insert",
        payload: { ...row },
      }),
    );
  }

  void noteLocalWrite(storeId);
}

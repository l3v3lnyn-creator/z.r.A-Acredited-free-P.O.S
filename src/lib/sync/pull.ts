import {
  db,
  type LocalInvoice,
  type LocalOrderItem,
  type LocalPurchaseOrder,
  type LocalPurchaseOrderItem,
  type LocalRestaurantOrder,
  type LocalRolePermission,
  type LocalShiftClosure,
} from "../db";
import { supabase } from "../supabase";
import { cacheListRow, LIST_TABLES, type ListTable } from "../repo/lists";
import { sanitizeForWire } from "./wire";

type Row = Record<string, unknown> & {
  id: string;
  store_id?: string;
  updated_at?: string;
  deleted_at?: string | null;
};

interface TablePage {
  rows: Row[];
  next_cursor: { ts: string; id: string };
  has_more: boolean;
}

interface PullResponse {
  server_time: string;
  tables: Record<string, TablePage>;
}

export interface PullResult {
  pulled: number;
  offline: boolean;
  error?: string;
}

const CURSOR_KEY = (storeId: string) => `sync_cursors:${storeId}`;

async function getCursors(storeId: string): Promise<Record<string, { ts: string; id: string }>> {
  const row = await db.meta.get(CURSOR_KEY(storeId));
  return (row?.value as Record<string, { ts: string; id: string }>) ?? {};
}

async function saveCursors(storeId: string, cursors: Record<string, { ts: string; id: string }>): Promise<void> {
  await db.meta.put({ key: CURSOR_KEY(storeId), value: cursors });
}

async function tombstone(storeId: string, entity: string, entityId: string, deletedAt: string): Promise<void> {
  await db.tombstones.put({
    key: `${entity}:${entityId}`,
    store_id: storeId,
    entity,
    entity_id: entityId,
    deleted_at: deletedAt,
  });
}

/**
 * True while a local edit for this row is still waiting in the outbox. The
 * server copy is older than what the cashier just typed, so applying it would
 * silently undo the edit; the row stays local-first until the op drains.
 */
async function hasPendingWrite(entity: string, entityId: string): Promise<boolean> {
  const ops = await db.outbox.where("entity").equals(entity).toArray();
  return ops.some(
    (op) => op.entity_id === entityId && op.status !== "done" && op.status !== "conflict",
  );
}

async function hasPendingStock(productId: string): Promise<boolean> {
  const ops = await db.outbox.where("entity").equals("stock_movement").toArray();
  return ops.some(
    (op) =>
      op.status !== "done" &&
      op.status !== "conflict" &&
      String(op.payload?.product_id ?? "") === productId,
  );
}

/**
 * A payment, refund or note queued on this till is newer than the server copy.
 * Pulling over it would put the old balance back and confuse the cashier, so
 * the invoice stays local-first until those ops drain.
 */
async function hasPendingInvoiceWrite(invoiceId: string, localid?: string | null): Promise<boolean> {
  if (await hasPendingWrite("invoice", invoiceId)) return true;
  const ops = await db.outbox.where("entity").equals("payment").toArray();
  return ops.some(
    (op) =>
      op.status !== "done" &&
      op.status !== "conflict" &&
      (String(op.payload?.invoice_id ?? "") === invoiceId ||
        (!!localid && String(op.payload?.invoice_localid ?? "") === localid)),
  );
}

async function upsertInvoices(rows: Row[]): Promise<number> {
  let n = 0;
  for (const row of rows) {
    if (row.deleted_at) {
      await db.invoices.delete(row.id);
      await tombstone(String(row.store_id), "invoice", row.id, String(row.deleted_at));
      n += 1;
      continue;
    }
    // Local payments and edits win until the outbox drains.
    if (await hasPendingInvoiceWrite(row.id, row.localid ? String(row.localid) : null)) continue;
    const existing = await db.invoices.get(row.id);
    if (existing?.updated_at && String(existing.updated_at) > String(row.updated_at ?? "")) continue;
    const merged: LocalInvoice = {
      ...(existing ?? {}),
      ...(row as unknown as LocalInvoice),
      local_receipt_no: (row.local_receipt_no as string | null) ?? existing?.local_receipt_no ?? null,
      sync_state: "synced",
    };
    await db.invoices.put(merged);
    n += 1;
  }
  return n;
}

async function applyPage(key: string, page: TablePage): Promise<number> {
  const received = page.rows ?? [];
  if (received.length === 0) return 0;

  // Server rows are written straight into Dexie, so make them JSON-safe and
  // require a primary key: one row without `id` would abort the whole pull.
  const rows: Row[] = [];
  for (const raw of received) {
    const row = sanitizeForWire(raw).value as Row | null;
    if (!row || typeof row.id !== "string" || row.id.length === 0) {
      console.warn(`[sync] skipped ${key} row without a usable id`);
      continue;
    }
    rows.push(row);
  }
  if (rows.length === 0) return 0;

  const storeId = String(rows[0].store_id ?? "");

  switch (key) {
    case "products":
      for (const r of rows) {
        if (r.deleted_at) { await db.products.delete(r.id); await tombstone(storeId, "product", r.id, String(r.deleted_at)); }
        else if (!(await hasPendingWrite("product", r.id))) await db.products.put(r as never);
      }
      return rows.length;
    case "customers":
      for (const r of rows) {
        if (r.deleted_at) { await db.customers.delete(r.id); await tombstone(storeId, "customer", r.id, String(r.deleted_at)); }
        else await db.customers.put(r as never);
      }
      return rows.length;
    case "invoices":
      return upsertInvoices(rows);
    case "menu_categories":
      for (const r of rows) {
        if (r.deleted_at) { await db.menu_categories.delete(r.id); await tombstone(storeId, "menu_category", r.id, String(r.deleted_at)); }
        else if (!(await hasPendingWrite("menu_category", r.id))) await db.menu_categories.put(r as never);
      }
      return rows.length;
    case "menu_items":
      for (const r of rows) {
        if (r.deleted_at) { await db.menu_items.delete(r.id); await tombstone(storeId, "menu_item", r.id, String(r.deleted_at)); }
        else if (!(await hasPendingWrite("menu_item", r.id))) await db.menu_items.put(r as never);
      }
      return rows.length;
    case "departments":
      for (const r of rows) {
        if (!(await hasPendingWrite("department", r.id))) await db.departments.put(r as never);
      }
      return rows.length;
    case "restaurant_tables":
      for (const r of rows) {
        if (r.deleted_at) { await db.restaurant_tables.delete(r.id); await tombstone(storeId, "table", r.id, String(r.deleted_at)); }
        else await db.restaurant_tables.put(r as never);
      }
      return rows.length;
    case "restaurant_orders":
      for (const r of rows) {
        if (r.deleted_at) {
          await db.restaurant_orders.delete(r.id);
          await tombstone(storeId, "restaurant_order", r.id, String(r.deleted_at));
          continue;
        }
        const existing = await db.restaurant_orders.get(r.id);
        // A local edit that has not reached the server yet must win until the
        // outbox drains, otherwise a pull would silently undo it.
        if (existing?.updated_at && String(existing.updated_at) > String(r.updated_at ?? "")) continue;
        await db.restaurant_orders.put({
          ...(existing ?? {}),
          ...(r as unknown as Partial<LocalRestaurantOrder>),
          sync_state: "synced",
        } as LocalRestaurantOrder);
      }
      return rows.length;
    case "restaurant_order_items":
      for (const r of rows) {
        if (r.deleted_at) {
          await db.restaurant_order_items.delete(r.id);
          await tombstone(storeId, "restaurant_order_item", r.id, String(r.deleted_at));
          continue;
        }
        const existing = await db.restaurant_order_items.get(r.id);
        if (existing?.updated_at && String(existing.updated_at) > String(r.updated_at ?? "")) continue;
        await db.restaurant_order_items.put({
          ...(existing ?? {}),
          ...(r as unknown as Partial<LocalOrderItem>),
        } as LocalOrderItem);
      }
      return rows.length;
    case "purchase_orders":
      for (const r of rows) {
        // A locally created/received order wins until its ops have drained.
        if (await hasPendingWrite("purchase_order", r.id)) continue;
        const existing = await db.purchase_orders.get(r.id);
        if (existing?.updated_at && String(existing.updated_at) > String(r.updated_at ?? "")) continue;
        await db.purchase_orders.put({
          ...(existing ?? {}),
          ...(r as unknown as LocalPurchaseOrder),
          // PostgREST/jsonb sends numerics as strings; keep the read path typed.
          total: Number(r.total ?? 0),
        });
      }
      return rows.length;
    case "purchase_order_items":
      for (const r of rows) {
        if (await hasPendingWrite("purchase_order_item", r.id)) continue;
        const existing = await db.purchase_order_items.get(r.id);
        if (existing?.updated_at && String(existing.updated_at) > String(r.updated_at ?? "")) continue;
        await db.purchase_order_items.put({
          ...(existing ?? {}),
          ...(r as unknown as LocalPurchaseOrderItem),
          quantity_ordered: Number(r.quantity_ordered ?? 0),
          quantity_received: Number(r.quantity_received ?? 0),
          unit_cost: Number(r.unit_cost ?? 0),
        });
      }
      return rows.length;
    case "inventory_locations":
      for (const r of rows) await db.locations.put(r as never);
      return rows.length;
    case "location_access_settings":
      for (const r of rows) {
        const sid = String(r.store_id ?? "");
        const userId = String(r.user_id ?? "");
        if (!sid || !userId) continue;
        if (await hasPendingWrite("location_access", userId)) continue;
        // Local rows use a stable `${store}:${user}` id; drop them before
        // storing the server UUID so the same rule cannot appear twice.
        await db.location_access_settings
          .where({ store_id: sid, user_id: userId })
          .delete();
        await db.location_access_settings.put(r as never);
      }
      return rows.length;
    case "location_access":
      for (const r of rows) {
        const sid = String(r.store_id ?? "");
        const userId = String(r.user_id ?? "");
        const locationId = String(r.location_id ?? "");
        if (!sid || !userId || !locationId) continue;
        if (await hasPendingWrite("location_access", userId)) continue;
        await db.location_access
          .where({ store_id: sid, user_id: userId })
          .filter((row) => row.location_id === locationId)
          .delete();
        await db.location_access.put(r as never);
      }
      return rows.length;
    case "role_permissions": {
      for (const r of rows) {
        const sid = String(r.store_id ?? "");
        const role = String(r.role ?? "");
        const fid = Number(r.function_id);
        if (!sid || !role || !Number.isFinite(fid)) continue;
        // A queued local edit wins until it has reached the server, even when
        // it is stored under a different local row id.
        const localPending = await db.outbox
          .where({ store_id: sid })
          .filter(
            (op) =>
              op.entity === "role_permission" &&
              op.status !== "done" &&
              op.status !== "conflict",
          )
          .toArray()
          .then((ops) =>
            ops.some((op) => {
              const payload = op.payload as Record<string, unknown>;
              return String(payload.role) === role && Number(payload.function_id) === fid;
            }),
          );
        if (localPending) continue;
        await db.role_permissions
          .where({ store_id: sid, role })
          .filter((local) => Number(local.function_id) === fid)
          .delete();
        await db.role_permissions.put({
          ...(r as unknown as LocalRolePermission),
          function_value: Number(r.function_value) || 0,
        });
      }
      return rows.length;
    }
    case "stock_levels":
      for (const r of rows) {
        // Local stock edits travel as stock_movement ops; keep the locally
        // computed level until those have been applied on the server.
        if (await hasPendingStock(String(r.product_id ?? ""))) continue;
        const sid = String(r.store_id ?? "");
        if (!sid) continue;
        // The server assigns its own id to levels created by a movement, so
        // drop any other local row for the same product+location first. Two
        // rows would be summed by the read path and double the stock.
        const existing = await db.stock_levels
          .where({ store_id: sid, product_id: String(r.product_id), location_id: String(r.location_id) })
          .toArray();
        for (const row of existing) {
          if (row.id && row.id !== r.id) await db.stock_levels.delete(row.id);
        }
        await db.stock_levels.put(r as never);
      }
      return rows.length;
    case "cash_transactions":
      for (const r of rows) await db.cash_transactions.put(r as never);
      return rows.length;
    case "shift_closures":
      for (const r of rows) {
        // A closure counted on this till wins until its op has been applied.
        if (await hasPendingWrite("shift_closure", r.id)) continue;
        await db.shift_closures.put({
          ...(r as unknown as LocalShiftClosure),
          opening_float: Number(r.opening_float ?? 0),
          cash_sales: Number(r.cash_sales ?? 0),
          pay_in: Number(r.pay_in ?? 0),
          pay_out: Number(r.pay_out ?? 0),
          expenses: Number(r.expenses ?? 0),
          expected_cash: Number(r.expected_cash ?? 0),
          counted_cash: Number(r.counted_cash ?? 0),
          variance: Number(r.variance ?? 0),
          note: (r.note as string | null) ?? null,
          sync_state: "synced",
        });
      }
      return rows.length;
    case "restaurant_table_groups":
    case "restaurant_kitchen_displays":
    case "restaurant_courses":
    case "restaurant_modifier_groups":
    case "restaurant_payment_methods": {
      const table = key as ListTable;
      if (!LIST_TABLES.includes(table)) return 0;
      const pending = await db.outbox
        .where({ store_id: storeId })
        .filter((op) => op.entity === "list")
        .toArray()
        .then((ops) =>
          new Set(
            ops
              .filter((op) => op.status !== "done" && op.status !== "conflict")
              .map((op) => op.entity_id),
          ),
        );
      for (const r of rows) {
        if (pending.has(`${table}:${r.id}`)) continue;
        await cacheListRow(table, r as Record<string, unknown> & { id: string; store_id: string });
      }
      return rows.length;
    }
    case "company_settings":
    case "other_settings":
    case "printer_settings":
      for (const r of rows) {
        const sid = String(r.store_id ?? "");
        if (!sid) continue;
        await db.settings.put({ key, store_id: sid, value: r, updated_at: String(r.updated_at ?? new Date().toISOString()) });
      }
      return rows.length;
    default:
      return 0;
  }
}

export async function pullOnce(storeId: string, limit = 500): Promise<PullResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { pulled: 0, offline: true };
  }

  const cursors = await getCursors(storeId);
  let pulled = 0;

  for (let page = 0; page < 20; page += 1) {
    let data: PullResponse | null = null;
    try {
      const res = await supabase.rpc("sync_pull", { p_store_id: storeId, p_cursors: cursors, p_limit: limit });
      if (res.error) {
        const message = res.error.message ?? "Pull failed";
        const offline = /fetch|network|failed to send|timeout|abort|signal is aborted/i.test(message);
        return { pulled, offline, error: message };
      }
      data = res.data as PullResponse;
    } catch (err) {
      return { pulled, offline: true, error: err instanceof Error ? err.message : "Network error" };
    }

    if (!data?.tables) break;

    let more = false;
    for (const [key, tablePage] of Object.entries(data.tables)) {
      pulled += await applyPage(key, tablePage);
      if (tablePage.next_cursor?.ts) cursors[key] = tablePage.next_cursor;
      if (tablePage.has_more) more = true;
    }

    await saveCursors(storeId, cursors);
    if (!more) break;
  }

  await db.meta.put({ key: `last_pull:${storeId}`, value: new Date().toISOString() });
  return { pulled, offline: false };
}

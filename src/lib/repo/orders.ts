import {
  db,
  newId,
  type LocalOrderItem,
  type LocalRestaurantOrder,
  type LocalTable,
  type OutboxOp,
} from "../db";
import { getDeviceId } from "../device";
import { noteLocalWrite } from "../sync/engine";
import { enqueueOp, enqueueOps, makeOp } from "../sync/queue";
import type {
  OrderCourse,
  OrderItem,
  OrderStatus,
  TableStatus,
  VatCategory,
} from "../types";

/**
 * Local-first data access for the restaurant / hospitality register.
 *
 * Every function here writes Dexie first and queues an outbox op second, so a
 * waiter can seat a table, send a ticket and settle a bill with no network at
 * all. The sync engine drains the queue when a connection returns.
 */

export const OPEN_ORDER_STATUSES: OrderStatus[] = ["open", "sent", "preparing", "ready", "served"];

const DEVICE = () => getDeviceId();

// ── Tables ──────────────────────────────────────────────────────────────────

export async function listTables(storeId: string, locationId?: string | null): Promise<LocalTable[]> {
  if (!storeId) return [];
  const rows = await db.restaurant_tables.where("store_id").equals(storeId).toArray();
  return rows
    .filter((t) => t.is_active !== false)
    .filter((t) => !locationId || locationId === "all" || t.location_id === locationId)
    .sort((a, b) =>
      String(a.table_number ?? "").localeCompare(String(b.table_number ?? ""), undefined, { numeric: true }),
    );
}

export interface TableInput {
  id?: string | null;
  table_number: string;
  seats: number;
  section: string | null;
  status?: TableStatus;
  is_active?: boolean;
  location_id?: string | null;
}

export async function saveTable(storeId: string, input: TableInput): Promise<LocalTable> {
  const now = new Date().toISOString();
  const id = input.id || newId();
  const row: LocalTable = {
    id,
    store_id: storeId,
    table_number: input.table_number,
    seats: input.seats,
    section: input.section,
    status: input.status ?? "available",
    is_active: input.is_active ?? true,
    location_id: input.location_id ?? null,
    created_at: now,
    updated_at: now,
  };

  await db.transaction("rw", db.restaurant_tables, db.outbox, async () => {
    const previous = await db.restaurant_tables.get(id);
    const stored = previous ? { ...previous, ...row, created_at: previous.created_at } : row;
    await db.restaurant_tables.put(stored);
    await enqueueOp(
      makeOp({
        storeId,
        deviceId: DEVICE(),
        entity: "table",
        entityId: id,
        op: previous ? "update" : "insert",
        payload: { ...stored },
      }),
    );
  });

  void noteLocalWrite(storeId);
  return (await db.restaurant_tables.get(id)) as LocalTable;
}

export async function setTableStatus(
  storeId: string,
  tableId: string,
  status: TableStatus,
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", db.restaurant_tables, db.outbox, async () => {
    // The server upserts the whole row from the payload, so send the merged
    // record. A partial payload would overwrite the table's name and seats.
    const current = await db.restaurant_tables.get(tableId);
    await db.restaurant_tables.update(tableId, { status, updated_at: now });
    await enqueueOp(
      makeOp({
        storeId,
        deviceId: DEVICE(),
        entity: "table",
        entityId: tableId,
        op: "update",
        payload: { ...(current ?? { id: tableId }), status, updated_at: now },
      }),
    );
  });
  void noteLocalWrite(storeId);
}

export async function deleteTable(storeId: string, tableId: string): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", db.restaurant_tables, db.outbox, async () => {
    const current = await db.restaurant_tables.get(tableId);
    await db.restaurant_tables.delete(tableId);
    await enqueueOp(
      makeOp({
        storeId,
        deviceId: DEVICE(),
        entity: "table",
        entityId: tableId,
        op: "update",
        // Soft-retire the row so other terminals stop showing it too.
        payload: {
          ...(current ?? { id: tableId }),
          id: tableId,
          is_active: false,
          status: "available",
          updated_at: now,
        },
      }),
    );
  });
  void noteLocalWrite(storeId);
}

// ── Orders ──────────────────────────────────────────────────────────────────

export type HydratedOrder = LocalRestaurantOrder & { items: LocalOrderItem[] };

async function hydrate(storeId: string, orders: LocalRestaurantOrder[]): Promise<HydratedOrder[]> {
  if (orders.length === 0) return [];
  const wanted = new Set(orders.map((o) => o.id));
  const items = await db.restaurant_order_items.where("store_id").equals(storeId).toArray();
  const byOrder = new Map<string, LocalOrderItem[]>();
  for (const item of items) {
    if (!wanted.has(item.order_id)) continue;
    const list = byOrder.get(item.order_id);
    if (list) list.push(item);
    else byOrder.set(item.order_id, [item]);
  }
  return orders.map((order) => ({
    ...order,
    items: (byOrder.get(order.id) ?? []).sort((a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")),
    ),
  }));
}

export interface ListOrderOptions {
  locationId?: string | null;
  statuses?: OrderStatus[];
  limit?: number;
}

export async function listOrders(storeId: string, opts: ListOrderOptions = {}): Promise<HydratedOrder[]> {
  if (!storeId) return [];
  let rows = await db.restaurant_orders.where("store_id").equals(storeId).toArray();

  rows = rows.filter((o) => !o.deleted_at);
  if (opts.locationId && opts.locationId !== "all") {
    rows = rows.filter((o) => o.location_id === opts.locationId);
  }
  if (opts.statuses) {
    const allowed = new Set(opts.statuses);
    rows = rows.filter((o) => allowed.has(o.status));
  }

  rows.sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));

  const hydrated = await hydrate(storeId, rows);
  return typeof opts.limit === "number" ? hydrated.slice(0, opts.limit) : hydrated;
}

/** Orders that still occupy a table or a service queue. */
export async function listOpenOrders(storeId: string, locationId?: string | null): Promise<HydratedOrder[]> {
  return listOrders(storeId, { locationId, statuses: OPEN_ORDER_STATUSES });
}

export async function getOrder(storeId: string, orderId: string): Promise<HydratedOrder | null> {
  const order = await db.restaurant_orders.get(orderId);
  if (!order || order.store_id !== storeId || order.deleted_at) return null;
  const [hydrated] = await hydrate(storeId, [order]);
  return hydrated ?? null;
}

export interface SaveOrderHeader {
  id?: string | null;
  order_number?: string;
  table_id: string | null;
  table_number: string | null;
  status: OrderStatus;
  party_size: number;
  server_name: string | null;
  subtotal: number;
  tax: number;
  service_charge: number;
  total: number;
  location_id: string | null;
  invoice_id?: string | null;
}

export interface NewOrderItem {
  product_id: string;
  product_name: string;
  plu: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  vat_cat: VatCategory;
  course: OrderCourse;
  notes: string | null;
  status?: OrderItem["status"];
}

export interface SaveOrderOptions {
  /** Delete this order's still-unsent ("pending") lines before adding new ones. */
  replacePending?: boolean;
}

export async function nextOrderNumber(storeId: string): Promise<string> {
  const today = new Date();
  const prefix = `ORD-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(
    today.getDate(),
  ).padStart(2, "0")}`;

  const rows = await db.restaurant_orders.where("store_id").equals(storeId).toArray();
  let highest = 0;
  for (const row of rows) {
    const number = String(row.order_number ?? "");
    if (!number.startsWith(prefix)) continue;
    const match = /-(\d+)$/.exec(number);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}-${String(highest + 1).padStart(3, "0")}`;
}

export async function saveOrder(
  storeId: string,
  header: SaveOrderHeader,
  newItems: NewOrderItem[] = [],
  opts: SaveOrderOptions = {},
): Promise<HydratedOrder> {
  const existing = header.id ? await db.restaurant_orders.get(header.id) : null;
  const orderId = header.id || newId();
  const now = new Date().toISOString();
  const orderNumber = header.order_number ?? existing?.order_number ?? (await nextOrderNumber(storeId));
  const createdAt = existing?.created_at ?? now;

  const ops: OutboxOp[] = [];
  const orderOp = makeOp({
    storeId,
    deviceId: DEVICE(),
    entity: "restaurant_order",
    entityId: orderId,
    op: existing ? "update" : "insert",
    payload: {
      ...header,
      id: orderId,
      order_number: orderNumber,
      created_at: createdAt,
      updated_at: now,
    },
  });
  ops.push(orderOp);

  let removedPending: string[] = [];
  if (opts.replacePending) {
    const currentItems = await db.restaurant_order_items.where("order_id").equals(orderId).toArray();
    removedPending = currentItems.filter((i) => i.status === "pending").map((i) => i.id);
    for (const id of removedPending) {
      ops.push(
        makeOp({
          storeId,
          deviceId: DEVICE(),
          entity: "restaurant_order_item",
          entityId: id,
          op: "delete",
          payload: { id },
        }),
      );
    }
  }

  const rows: LocalOrderItem[] = newItems.map((item) => ({
    ...item,
    id: newId(),
    order_id: orderId,
    store_id: storeId,
    status: item.status ?? "pending",
    created_at: now,
    updated_at: now,
  }));

  for (const row of rows) {
    ops.push(
      makeOp({
        storeId,
        deviceId: DEVICE(),
        entity: "restaurant_order_item",
        entityId: row.id,
        op: "insert",
        payload: { ...row },
        // The line cannot land before its parent order exists on the server.
        dependsOn: [orderOp.op_id],
      }),
    );
  }

  await db.transaction("rw", db.restaurant_orders, db.restaurant_order_items, db.outbox, async () => {
    const previous = await db.restaurant_orders.get(orderId);
    const stored: LocalRestaurantOrder = {
      ...(previous ?? {}),
      ...header,
      id: orderId,
      store_id: storeId,
      order_number: orderNumber,
      created_at: createdAt,
      updated_at: now,
      sync_state: "pending",
    } as LocalRestaurantOrder;

    await db.restaurant_orders.put(stored);
    if (removedPending.length > 0) await db.restaurant_order_items.bulkDelete(removedPending);
    if (rows.length > 0) await db.restaurant_order_items.bulkPut(rows);
    await enqueueOps(ops);
  });

  void noteLocalWrite(storeId);
  return (await getOrder(storeId, orderId)) as HydratedOrder;
}

export async function setOrderStatus(
  storeId: string,
  orderId: string,
  status: OrderStatus,
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", db.restaurant_orders, db.outbox, async () => {
    // The server upserts every column from the payload, so a partial payload
    // would wipe the order's totals and table link. Send the merged record.
    const current = await db.restaurant_orders.get(orderId);
    await db.restaurant_orders.update(orderId, { status, updated_at: now, sync_state: "pending" });
    await enqueueOp(
      makeOp({
        storeId,
        deviceId: DEVICE(),
        entity: "restaurant_order",
        entityId: orderId,
        op: "update",
        payload: { ...(current ?? { id: orderId }), status, updated_at: now },
      }),
    );
  });
  void noteLocalWrite(storeId);
}

export async function linkOrderInvoice(
  storeId: string,
  orderId: string,
  invoiceId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction("rw", db.restaurant_orders, db.outbox, async () => {
    const current = await db.restaurant_orders.get(orderId);
    await db.restaurant_orders.update(orderId, { invoice_id: invoiceId, updated_at: now, sync_state: "pending" });
    await enqueueOp(
      makeOp({
        storeId,
        deviceId: DEVICE(),
        entity: "restaurant_order",
        entityId: orderId,
        op: "update",
        payload: { ...(current ?? { id: orderId }), invoice_id: invoiceId, updated_at: now },
      }),
    );
  });
  void noteLocalWrite(storeId);
}

// ── Order items ─────────────────────────────────────────────────────────────

export async function setItemStatus(
  storeId: string,
  itemId: string,
  status: OrderItem["status"],
): Promise<void> {
  await setItemsStatus(storeId, [itemId], status);
}

export async function setItemsStatus(
  storeId: string,
  itemIds: string[],
  status: OrderItem["status"],
): Promise<void> {
  if (itemIds.length === 0) return;
  const now = new Date().toISOString();
  const ops: OutboxOp[] = [];

  await db.transaction("rw", db.restaurant_order_items, db.outbox, async () => {
    for (const id of itemIds) {
      // Server upserts all columns from the payload; keep the rest of the line.
      const current = await db.restaurant_order_items.get(id);
      await db.restaurant_order_items.update(id, { status, updated_at: now });
      ops.push(
        makeOp({
          storeId,
          deviceId: DEVICE(),
          entity: "restaurant_order_item",
          entityId: id,
          op: "update",
          payload: { ...(current ?? { id }), status, updated_at: now },
        }),
      );
    }
    await enqueueOps(ops);
  });
  void noteLocalWrite(storeId);
}

/** Mark every line on a settled order as served (except cancelled ones). */
export async function closeOrderItems(storeId: string, orderId: string): Promise<void> {
  const items = await db.restaurant_order_items.where("order_id").equals(orderId).toArray();
  const ids = items.filter((i) => i.status !== "cancelled" && i.status !== "served").map((i) => i.id);
  await setItemsStatus(storeId, ids, "served");
}

/** Recompute the parent order status from its lines after a kitchen update. */
export async function syncOrderStatusFromItems(storeId: string, orderId: string): Promise<OrderStatus | null> {
  const order = await db.restaurant_orders.get(orderId);
  if (!order) return null;
  if (order.status === "paid" || order.status === "cancelled") return order.status;

  const items = await db.restaurant_order_items.where("order_id").equals(orderId).toArray();
  const active = items.filter((i) => i.status !== "served" && i.status !== "cancelled");
  if (active.length === 0) {
    if (order.status !== "served") await setOrderStatus(storeId, orderId, "served");
    return "served";
  }

  const allReady = active.every((i) => i.status === "ready");
  const anyStarted = items.some((i) => i.status === "preparing" || i.status === "ready");
  const next: OrderStatus = allReady ? "ready" : anyStarted ? "preparing" : "sent";

  if (next !== order.status) await setOrderStatus(storeId, orderId, next);
  return next;
}

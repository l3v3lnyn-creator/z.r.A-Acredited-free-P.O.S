import { db, newId, type LocalPurchaseOrder, type LocalPurchaseOrderItem } from "../db";
import { getDeviceId } from "../device";
import { supabase } from "../supabase";
import { enqueueOp, makeOp } from "../sync/queue";
import { noteLocalWrite } from "../sync/engine";
import { adjustStock } from "./catalog";
import { postPurchaseReceiptJournal } from "../accounting";
import { logAudit } from "../audit";
import type { PurchaseOrder, PurchaseOrderItem, PurchaseOrderStatus } from "../types";

/**
 * Purchase orders are local-first. Creating one and receiving stock used to
 * insert straight into PostgREST, so both failed with "TypeError: Failed to
 * fetch" on a till with no network. The order, its lines and the stock
 * movements now queue through the outbox.
 */

async function pendingIds(entity: string): Promise<Set<string>> {
  const ops = await db.outbox.where("entity").equals(entity).toArray();
  return new Set(
    ops.filter((op) => op.status !== "done" && op.status !== "conflict").map((op) => op.entity_id),
  );
}

export interface PurchaseOrdersSnapshot {
  orders: PurchaseOrder[];
  items: Record<string, PurchaseOrderItem[]>;
}

function group(orders: LocalPurchaseOrder[], items: LocalPurchaseOrderItem[]): PurchaseOrdersSnapshot {
  const map: Record<string, PurchaseOrderItem[]> = {};
  for (const it of items) (map[it.purchase_order_id] ??= []).push(it);
  for (const list of Object.values(map)) {
    list.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }
  return {
    orders: [...orders].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
    items: map,
  };
}

export async function readPurchaseOrders(storeId: string): Promise<PurchaseOrdersSnapshot> {
  const [orders, items] = await Promise.all([
    db.purchase_orders.where({ store_id: storeId }).toArray(),
    db.purchase_order_items.where({ store_id: storeId }).toArray(),
  ]);
  return group(orders, items);
}

/** Cache refresh; a failed request keeps the cached snapshot on screen. */
export async function refreshPurchaseOrders(storeId: string): Promise<PurchaseOrdersSnapshot> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return readPurchaseOrders(storeId);

  const [orderRes, itemRes] = await Promise.all([
    supabase.from("purchase_orders").select("*").eq("store_id", storeId).order("created_at", { ascending: false }),
    supabase.from("purchase_order_items").select("*").eq("store_id", storeId).order("created_at", { ascending: true }),
  ]);
  if (orderRes.error || itemRes.error) return readPurchaseOrders(storeId);

  const [pendingOrders, pendingItems] = await Promise.all([
    pendingIds("purchase_order"),
    pendingIds("purchase_order_item"),
  ]);
  const orders = ((orderRes.data ?? []) as LocalPurchaseOrder[])
    .filter((o) => !pendingOrders.has(o.id))
    .map((o) => ({ ...o, total: Number(o.total) }));
  const items = ((itemRes.data ?? []) as LocalPurchaseOrderItem[])
    .filter((i) => !pendingItems.has(i.id))
    .map((i) => ({
      ...i,
      quantity_ordered: Number(i.quantity_ordered),
      quantity_received: Number(i.quantity_received),
      unit_cost: Number(i.unit_cost),
    }));

  if (orders.length > 0) await db.purchase_orders.bulkPut(orders);
  if (items.length > 0) await db.purchase_order_items.bulkPut(items);
  return readPurchaseOrders(storeId);
}

export interface NewPurchaseOrderLine {
  productId: string;
  quantity: number;
  unitCost: number;
}

export async function queuePurchaseOrderCreate(
  storeId: string,
  input: {
    poNumber: string;
    supplierId?: string | null;
    locationId: string | null;
    notes: string | null;
    total: number;
    lines: NewPurchaseOrderLine[];
  },
): Promise<LocalPurchaseOrder> {
  const now = new Date().toISOString();
  const order: LocalPurchaseOrder = {
    id: newId(),
    store_id: storeId,
    po_number: input.poNumber,
    supplier_id: input.supplierId ?? null,
    location_id: input.locationId,
    status: "draft",
    total: input.total,
    notes: input.notes,
    expected_date: null,
    created_at: now,
    updated_at: now,
  };

  const orderOp = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "purchase_order",
    entityId: order.id,
    op: "insert",
    // Supplier ids are local to this till until the supplier directory syncs,
    // so the server row carries no supplier instead of failing a foreign key.
    payload: { ...order, supplier_id: null } as unknown as Record<string, unknown>,
  });

  // purchase_order_items has a unique (purchase_order_id, product_id) index, so
  // two picks of the same product must become one line.
  const merged = new Map<string, NewPurchaseOrderLine>();
  for (const line of input.lines) {
    const prev = merged.get(line.productId);
    merged.set(line.productId, prev
      ? { ...prev, quantity: prev.quantity + line.quantity }
      : { ...line });
  }

  const items: LocalPurchaseOrderItem[] = [...merged.values()].map((line) => ({
    id: newId(),
    store_id: storeId,
    purchase_order_id: order.id,
    product_id: line.productId,
    quantity_ordered: line.quantity,
    quantity_received: 0,
    unit_cost: line.unitCost,
    created_at: now,
    updated_at: now,
  }));

  await db.transaction("rw", db.purchase_orders, db.purchase_order_items, db.outbox, async () => {
    await db.purchase_orders.put(order);
    if (items.length > 0) await db.purchase_order_items.bulkPut(items);
    await enqueueOp(orderOp);
    for (const item of items) {
      await enqueueOp(
        makeOp({
          storeId,
          deviceId: getDeviceId(),
          entity: "purchase_order_item",
          entityId: item.id,
          op: "insert",
          payload: { ...item } as unknown as Record<string, unknown>,
          // A line cannot exist before its order on the server.
          dependsOn: [orderOp.op_id],
        }),
      );
    }
  });

  void noteLocalWrite(storeId);

  await logAudit({
    storeId,
    action: "purchase.create",
    entity: "purchase_order",
    entityId: order.id,
    summary: `Created ${order.po_number} · ${items.length} line(s) · ${input.total.toFixed(2)}`,
    details: { supplierId: order.supplier_id, lines: items.length, total: input.total },
  });

  return order;
}

/**
 * Receives `receiving[itemId]` units: queues the stock movement through
 * `adjustStock` (which also writes the readable adjustment history) and updates
 * the order line and header locally.
 */
export async function queuePurchaseOrderReceive(
  storeId: string,
  order: PurchaseOrder,
  items: PurchaseOrderItem[],
  receiving: Record<string, number>,
): Promise<void> {
  const now = new Date().toISOString();
  const deviceId = getDeviceId();
  let receivedValue = 0;

  for (const item of items) {
    const recv = Number(receiving[item.id] ?? 0);
    if (!Number.isFinite(recv) || recv <= 0) continue;
    receivedValue += recv * Number(item.unit_cost ?? 0);

    const nextItem: LocalPurchaseOrderItem = {
      ...(item as LocalPurchaseOrderItem),
      store_id: storeId,
      quantity_received: Number(item.quantity_received ?? 0) + recv,
      updated_at: now,
    };
    await db.purchase_order_items.put(nextItem);
    await enqueueOp(
      makeOp({
        storeId,
        deviceId,
        entity: "purchase_order_item",
        entityId: nextItem.id,
        op: "update",
        payload: { ...nextItem } as unknown as Record<string, unknown>,
      }),
    );

    await adjustStock(storeId, {
      productId: item.product_id,
      locationId: order.location_id,
      delta: recv,
      reason: "restock",
      notes: `PO ${order.po_number}`,
      reference: order.po_number,
    });
  }

  const allReceived =
    items.length > 0 &&
    items.every((it) => Number(it.quantity_received ?? 0) + Number(receiving[it.id] ?? 0) >= Number(it.quantity_ordered));
  const status: PurchaseOrderStatus = allReceived ? "received" : "partially_received";
  const total = items.reduce(
    (sum, it) => sum + Number(it.unit_cost) * (Number(it.quantity_received ?? 0) + Number(receiving[it.id] ?? 0)),
    0,
  );

  const nextOrder: LocalPurchaseOrder = {
    ...(order as LocalPurchaseOrder),
    store_id: storeId,
    status,
    total,
    updated_at: now,
  };
  await db.purchase_orders.put(nextOrder);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId,
      entity: "purchase_order",
      entityId: nextOrder.id,
      op: "update",
      payload: { ...nextOrder } as unknown as Record<string, unknown>,
    }),
  );

  void noteLocalWrite(storeId);

  const supplier = order.supplier_id ? await db.suppliers.get(order.supplier_id) : undefined;

  if (receivedValue > 0) {
    await postPurchaseReceiptJournal(storeId, {
      receiptId: newId(),
      date: now.slice(0, 10),
      amount: receivedValue,
      supplierName: supplier?.name ?? null,
      poNumber: order.po_number,
    });
  }

  await logAudit({
    storeId,
    action: "purchase.receive",
    entity: "purchase_order",
    entityId: order.id,
    summary: `Received stock on ${order.po_number} · ${receivedValue.toFixed(2)}${supplier ? ` from ${supplier.name}` : ""}`,
    details: {
      receivedValue,
      supplierId: order.supplier_id,
      status,
      receiving,
    },
  });
}

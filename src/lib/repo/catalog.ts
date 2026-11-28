import { db, type LocalMenuItem, type LocalProduct, type LocalTable } from "../db";
import { getDeviceId } from "../device";
import { supabase } from "../supabase";
import { noteLocalWrite } from "../sync/engine";
import { makeOp, enqueueOp } from "../sync/queue";
import type { MenuCategory, MenuItem, RestaurantTable, ZraProduct } from "../types";

function mergeStock(products: LocalProduct[], levels: { product_id: string; quantity: number }[]): ZraProduct[] {
  const byProduct = new Map<string, number>();
  for (const level of levels) {
    byProduct.set(level.product_id, (byProduct.get(level.product_id) ?? 0) + Number(level.quantity));
  }
  return products.map((p) => {
    const qty = byProduct.get(p.id);
    return qty === undefined ? (p as ZraProduct) : ({ ...p, stock_quantity: qty } as ZraProduct);
  });
}

export async function readProducts(storeId: string, locationId?: string | null): Promise<ZraProduct[]> {
  const products = await db.products.where({ store_id: storeId }).toArray();
  const active = products.filter((p) => !p.archive);

  let levels = await db.stock_levels.where({ store_id: storeId }).toArray();
  if (locationId && locationId !== "all") {
    levels = levels.filter((l) => l.location_id === locationId);
  }

  return mergeStock(active, levels);
}

export async function refreshProducts(storeId: string): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;

  const [prodRes, locRes, levelRes] = await Promise.all([
    supabase.from("zra_products").select("*").eq("store_id", storeId).eq("archive", false),
    supabase.from("inventory_locations").select("*").eq("store_id", storeId),
    supabase.from("stock_levels").select("*").eq("store_id", storeId),
  ]);

  if (prodRes.error) throw new Error(prodRes.error.message);

  const products = ((prodRes.data ?? []) as ZraProduct[]).map((p) => ({ ...p, store_id: storeId })) as LocalProduct[];
  const locations = ((locRes.data ?? []) as { id: string }[]).map((l) => ({ ...l, store_id: storeId }));

  await db.transaction("rw", db.products, db.locations, db.stock_levels, async () => {
    if (products.length > 0) await db.products.bulkPut(products);
    if (locations.length > 0) await db.locations.bulkPut(locations as any);
    if (levelRes.data) {
      await db.stock_levels.bulkPut(
        (levelRes.data as { id: string; product_id: string; location_id: string; quantity: number; updated_at: string }[]).map(
          (l) => ({ ...l, store_id: storeId }),
        ) as any,
      );
    }
  });

  // Enqueue sync ops for products (entity: "product" is in OutboxEntity union)
  for (const p of products) {
    const op = makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "product",
      entityId: p.id,
      op: "update",
      payload: { ...p, store_id: undefined },
    });
    await enqueueOp(op);
  }

  return products.length;
}

export async function readMenu(
  storeId: string,
  locationId?: string | null,
): Promise<{ categories: MenuCategory[]; items: MenuItem[] }> {
  let categories = await db.menu_categories.where({ store_id: storeId }).toArray();
  let items = await db.menu_items.where({ store_id: storeId }).toArray();

  if (locationId && locationId !== "all") {
    categories = categories.filter((c) => !c.location_id || c.location_id === locationId);
    items = items.filter((i) => !i.location_id || i.location_id === locationId);
  }

  categories.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  items.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  return { categories: categories as MenuCategory[], items: items as MenuItem[] };
}

export async function refreshMenu(storeId: string): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;

  const [catRes, itemRes] = await Promise.all([
    supabase.from("menu_categories").select("*").eq("store_id", storeId),
    supabase.from("menu_items").select("*").eq("store_id", storeId),
  ]);

  if (catRes.error) throw new Error(catRes.error.message);

  const categories: MenuCategory[] = ((catRes.data ?? []) as MenuCategory[]).map((c) => ({ ...c, store_id: storeId }));
  const items: MenuItem[] = ((itemRes.data ?? []) as MenuItem[]).map((i) => ({ ...i, store_id: storeId }));

  await db.transaction("rw", db.menu_categories, db.menu_items, async () => {
    await db.menu_categories.bulkPut(categories as any);
    await db.menu_items.bulkPut(items as any);
  });

  // Enqueue sync ops for menu categories and items
  for (const c of categories) {
    const op = makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "menu_category",
      entityId: c.id,
      op: "update",
      payload: { ...c, store_id: undefined },
    });
    await enqueueOp(op);
  }
  for (const i of items) {
    const op = makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "menu_item",
      entityId: i.id,
      op: "update",
      payload: { ...i, store_id: undefined },
    });
    await enqueueOp(op);
  }

  return items.length;
}

export async function readTables(storeId: string): Promise<RestaurantTable[]> {
  const rows = await db.restaurant_tables.where({ store_id: storeId }).toArray();
  return (rows as RestaurantTable[]).sort((a, b) => a.table_number.localeCompare(b.table_number));
}

export async function refreshTables(storeId: string): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  const { data, error } = await supabase.from("restaurant_tables").select("*").eq("store_id", storeId);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as RestaurantTable[]).map((t) => ({ ...t, store_id: storeId })) as LocalTable[];
  if (rows.length > 0) await db.restaurant_tables.bulkPut(rows);

  // Enqueue sync op for table (entity: "table" is in OutboxEntity union)
  if (rows.length > 0) {
    const op = makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "table",
      entityId: rows[0].id,
      op: "update",
      payload: { ...rows[0], store_id: undefined },
    });
    await enqueueOp(op);
  }

  return rows.length;
}

export async function readLocations(storeId: string): Promise<{ id: string; name: string }[]> {
  const rows = await db.locations.where({ store_id: storeId }).toArray();
  return rows.map((l) => ({ id: l.id, name: l.name }));
}

export async function queueProductUpdate(
  storeId: string,
  product: Partial<ZraProduct> & { id: string },
  baseUpdatedAt?: string | null,
): Promise<void> {
  const existing = await db.products.get(product.id);
  if (existing) {
    await db.products.put({ ...existing, ...product } as LocalProduct);
  }

  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "product",
    entityId: product.id,
    op: "update",
    payload: { ...product, store_id: storeId },
    baseUpdatedAt: baseUpdatedAt ?? existing?.updated_at ?? null,
  });

  await enqueueOp(op);
  void noteLocalWrite(storeId);
}

export async function queueMenuItemSave(storeId: string, item: Partial<MenuItem> & { id: string }): Promise<void> {
  const existing = await db.menu_items.get(item.id);
  const next: LocalMenuItem = {
    ...(existing ?? ({} as LocalMenuItem)),
    ...item,
    store_id: storeId,
    updated_at: new Date().toISOString(),
  } as LocalMenuItem;

  // Use makeOp+enqueueOp pattern (same as invoices.ts does)
  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "menu_item",
    entityId: item.id,
    op: existing ? "update" : "insert",
    payload: { ...next } as Record<string, unknown>,
  });

  await db.transaction("rw", db.menu_items, async () => {
    await db.menu_items.put(next);
  });
  await enqueueOp(op);
  void noteLocalWrite(storeId);
}

export async function queueTableSave(storeId: string, table: Partial<RestaurantTable> & { id: string }): Promise<void> {
  const existing = await db.restaurant_tables.get(table.id);
  const next: LocalTable = {
    ...(existing ?? ({} as LocalTable)),
    ...table,
    store_id: storeId,
    updated_at: new Date().toISOString(),
  } as LocalTable;

  // Use makeOp+enqueueOp pattern
  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "table",
    entityId: table.id,
    op: existing ? "update" : "insert",
    payload: { ...next } as Record<string, unknown>,
  });

  await db.transaction("rw", db.restaurant_tables, async () => {
    await db.restaurant_tables.put(next);
  });
  await enqueueOp(op);
  void noteLocalWrite(storeId);
}
import { db, newId, type LocalDepartment, type LocalLocation, type LocalMenuCategory, type LocalMenuItem, type LocalProduct, type LocalStockAdjustment, type LocalStockLevel, type LocalTable } from "../db";
import { getDeviceId } from "../device";
import { supabase } from "../supabase";
import { noteLocalWrite } from "../sync/engine";
import { makeOp, enqueueOp } from "../sync/queue";
import type { MenuCategory, MenuItem, RestaurantTable, ZraProduct } from "../types";
import type { AdjustmentReasonCode } from "../types";
import { logAudit } from "../audit";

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

/**
 * Products whose stock has an op still waiting in the outbox. Their local level
 * is newer than the server copy, so refreshes must not overwrite it.
 */
async function pendingStockProductIds(): Promise<Set<string>> {
  const ops = await db.outbox.where("entity").equals("stock_movement").toArray();
  return new Set(
    ops
      .filter((op) => op.status !== "done" && op.status !== "conflict")
      .map((op) => String(op.payload?.product_id ?? "")),
  );
}

/** Row ids with an unsynced local edit for this entity. */
async function pendingEntityIds(entity: string): Promise<Set<string>> {
  const ops = await db.outbox.where("entity").equals(entity).toArray();
  return new Set(
    ops
      .filter((op) => op.status !== "done" && op.status !== "conflict")
      .map((op) => op.entity_id),
  );
}

/**
 * Writes one location's stock level, removing any local row for the same
 * product+location that used a different id. The server assigns its own id to
 * levels created by a movement, so without this a pull would leave two rows and
 * double-count the stock.
 */
async function putStockLevel(level: LocalStockLevel): Promise<void> {
  if (!level.id) return;
  const existing = await db.stock_levels
    .where({ store_id: level.store_id, product_id: level.product_id, location_id: level.location_id })
    .toArray();
  for (const row of existing) {
    if (row.id && row.id !== level.id) await db.stock_levels.delete(row.id);
  }
  await db.stock_levels.put(level);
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

/**
 * PostgREST returns at most 1000 rows per request unless the caller pages.
 * Reconciliation only runs below that cap so a truncated page can never look
 * like "the server deleted the rest of the catalogue".
 */
const PRODUCT_PAGE_LIMIT = 1000;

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

  const pending = await pendingEntityIds("product");
  const pendingStock = await pendingStockProductIds();
  await db.transaction("rw", db.products, db.locations, db.stock_levels, async () => {
    const safeProducts = products.filter((p) => !pending.has(p.id));
    if (safeProducts.length > 0) await db.products.bulkPut(safeProducts);
    if (locations.length > 0) await db.locations.bulkPut(locations as LocalLocation[]);
    const levels = (levelRes.data ?? []) as Array<{
      id: string;
      product_id: string;
      location_id: string;
      quantity: number;
      updated_at: string;
    }>;
    for (const level of levels) {
      // A queued movement is newer than this row; keep the local quantity.
      if (pendingStock.has(level.product_id)) continue;
      await putStockLevel({ ...level, quantity: Number(level.quantity), store_id: storeId });
    }

    // Reconcile with the server: archived and hard-deleted products are simply
    // absent from the response, so drop local copies that are no longer listed.
    // Unsynced rows stay put until their queued op drains.
    if (products.length < PRODUCT_PAGE_LIMIT) {
      const remoteIds = new Set(products.map((p) => p.id));
      const local = await db.products.where({ store_id: storeId }).toArray();
      const staleIds = local
        .filter((p) => !remoteIds.has(p.id) && !pending.has(p.id) && !pendingStock.has(p.id))
        .map((p) => p.id);
      if (staleIds.length > 0) {
        await db.products.bulkDelete(staleIds);
      }

      // A stock row can outlive its product row (for example when a queued
      // product delete drained before the next refresh), so sweep orphans even
      // when no product row looked stale this time.
      const orphanLevels = (await db.stock_levels.where({ store_id: storeId }).toArray()).filter(
        (l) =>
          !remoteIds.has(l.product_id) && !pending.has(l.product_id) && !pendingStock.has(l.product_id),
      );
      const orphanIds = orphanLevels
        .map((l) => l.id)
        .filter((id): id is string => typeof id === "string");
      if (orphanIds.length > 0) {
        await db.stock_levels.bulkDelete(orphanIds);
      }
    }
  });

  // Read path only: these rows came *from* the server, so queueing them back
  // created a push/pull loop that grew the outbox by every product on each visit.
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

  const pendingCats = await pendingEntityIds("menu_category");
  const pendingItems = await pendingEntityIds("menu_item");
  await db.transaction("rw", db.menu_categories, db.menu_items, async () => {
    const safeCats = categories.filter((c) => !pendingCats.has(c.id));
    const safeItems = items.filter((i) => !pendingItems.has(i.id));
    if (safeCats.length > 0) await db.menu_categories.bulkPut(safeCats as LocalMenuCategory[]);
    if (safeItems.length > 0) await db.menu_items.bulkPut(safeItems as LocalMenuItem[]);
  });

  // Read path only: see refreshProducts — re-queueing server rows caused a loop.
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
  const pending = await pendingEntityIds("table");
  const safe = rows.filter((t) => !pending.has(t.id));
  if (safe.length > 0) await db.restaurant_tables.bulkPut(safe);

  // Read path only: see refreshProducts — re-queueing server rows caused a loop.
  return rows.length;
}

export async function readLocations(storeId: string): Promise<{ id: string; name: string }[]> {
  const rows = await db.locations.where({ store_id: storeId }).toArray();
  return rows.map((l) => ({ id: l.id, name: l.name }));
}

export async function readLocationsFull(storeId: string): Promise<LocalLocation[]> {
  const rows = await db.locations.where({ store_id: storeId }).toArray();
  return rows
    .filter((l) => l.is_active !== false)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Refresh the cached locations without pulling the whole product catalogue. */
export async function refreshLocations(storeId: string): Promise<LocalLocation[]> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return readLocationsFull(storeId);
  }

  const { data, error } = await supabase
    .from("inventory_locations")
    .select("*")
    .eq("store_id", storeId);

  if (error) return readLocationsFull(storeId);

  const pending = await pendingEntityIds("location");
  const rows = ((data ?? []) as Omit<LocalLocation, "store_id">[])
    .filter((row) => !pending.has(row.id))
    .map((row) => ({ ...row, store_id: storeId }));

  if (rows.length > 0) await db.locations.bulkPut(rows);
  return readLocationsFull(storeId);
}

/** Everything the inventory screen needs, straight from Dexie. */
export async function readInventory(
  storeId: string,
  locationId?: string | null,
): Promise<{ products: ZraProduct[]; levels: LocalStockLevel[]; locations: LocalLocation[] }> {
  const [products, levels, locations] = await Promise.all([
    db.products.where({ store_id: storeId }).toArray(),
    db.stock_levels.where({ store_id: storeId }).toArray(),
    readLocationsFull(storeId),
  ]);

  return {
    products: products.filter((p) => !p.archive) as ZraProduct[],
    // Keep the raw rows; the view needs per-location quantities, not just totals.
    levels: locationId && locationId !== "all"
      ? levels.filter((l) => l.location_id === locationId)
      : levels,
    locations,
  };
}

export async function readAdjustments(storeId: string): Promise<LocalStockAdjustment[]> {
  const rows = await db.stock_adjustments.where({ store_id: storeId }).toArray();
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100);
}

/**
 * Best-effort read of the adjustment history. Offline (or on a permission
 * error) the cached rows are returned instead of failing the whole screen.
 */
export async function refreshAdjustments(storeId: string): Promise<LocalStockAdjustment[]> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return readAdjustments(storeId);

  const { data, error } = await supabase
    .from("stock_adjustments")
    .select("*")
    .eq("store_id", storeId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) return readAdjustments(storeId);

  const rows = ((data ?? []) as Array<Omit<LocalStockAdjustment, "store_id">>).map((row) => ({
    ...row,
    store_id: storeId,
    quantity_change: Number(row.quantity_change),
  }));
  if (rows.length > 0) await db.stock_adjustments.bulkPut(rows);
  return readAdjustments(storeId);
}

export async function queueLocationSave(
  storeId: string,
  location: { id: string; name: string; code: string; address?: string | null },
): Promise<void> {
  const existing = await db.locations.get(location.id);
  const now = new Date().toISOString();
  const next: LocalLocation = {
    ...(existing ?? {}),
    id: location.id,
    store_id: storeId,
    name: location.name,
    code: location.code,
    address: location.address ?? null,
    is_active: existing?.is_active ?? true,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  } as LocalLocation;

  await db.locations.put(next);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "location",
      entityId: next.id,
      op: existing ? "update" : "insert",
      payload: { ...next } as Record<string, unknown>,
    }),
  );
  void noteLocalWrite(storeId);
}

export interface StockAdjustmentInput {
  productId: string;
  locationId: string | null;
  delta: number;
  reason: AdjustmentReasonCode;
  notes?: string | null;
  reference?: string | null;
}

/**
 * Applies a stock change locally and queues the ledger movement. The optional
 * `adjustment` block travels with the op so the server can store the readable
 * history row (reason, notes, reference) at the same time.
 */
export async function adjustStock(storeId: string, input: StockAdjustmentInput): Promise<number> {
  const delta = Number(input.delta);
  if (!Number.isFinite(delta) || delta === 0) return 0;

  const now = new Date().toISOString();
  const adjustmentId = newId();
  let resulting = 0;

  await db.transaction("rw", db.stock_levels, db.products, db.stock_adjustments, async () => {
    const product = await db.products.get(input.productId);
    if (input.locationId) {
      const level = await db.stock_levels
        .where({ store_id: storeId, product_id: input.productId, location_id: input.locationId })
        .first();
      resulting = Number(level?.quantity ?? 0) + delta;
      await db.stock_levels.put({
        id: level?.id ?? newId(),
        store_id: storeId,
        product_id: input.productId,
        location_id: input.locationId,
        quantity: resulting,
        updated_at: now,
      });
    } else {
      resulting = Number(product?.stock_quantity ?? 0) + delta;
    }

    if (product) {
      await db.products.update(input.productId, {
        stock_quantity: Number(product.stock_quantity ?? 0) + delta,
        updated_at: now,
      });
    }

    await db.stock_adjustments.put({
      id: adjustmentId,
      store_id: storeId,
      product_id: input.productId,
      location_id: input.locationId,
      quantity_change: delta,
      resulting_quantity: resulting,
      reason_code: input.reason,
      notes: input.notes ?? null,
      reference: input.reference ?? null,
      created_at: now,
    });
  });

  const movementId = newId();
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "stock_movement",
      entityId: movementId,
      op: "insert",
      payload: {
        id: movementId,
        product_id: input.productId,
        location_id: input.locationId,
        delta,
        reason: input.reason,
        device_id: getDeviceId(),
        adjustment: {
          id: adjustmentId,
          quantity_change: delta,
          resulting_quantity: resulting,
          reason_code: input.reason,
          notes: input.notes ?? null,
          reference: input.reference ?? null,
        },
      },
    }),
  );
  void noteLocalWrite(storeId);

  await logAudit({
    storeId,
    action: "stock.adjust",
    entity: "product",
    entityId: input.productId,
    summary: `Stock ${delta > 0 ? "+" : ""}${delta} · ${input.reason}`,
    details: {
      productId: input.productId,
      locationId: input.locationId,
      delta,
      resulting,
      notes: input.notes ?? null,
      reference: input.reference ?? null,
    },
  });

  return resulting;
}

export async function queueProductUpdate(
  storeId: string,
  product: Partial<ZraProduct> & { id: string },
  baseUpdatedAt?: string | null,
): Promise<void> {
  await queueProductSave(storeId, product, baseUpdatedAt);
}

/** Defaults for a brand-new product so the row is complete before it syncs. */
function productDefaults(storeId: string, id: string): LocalProduct {
  const now = new Date().toISOString();
  return {
    id,
    store_id: storeId,
    localid: newId(),
    plu: id,
    name: "Product",
    type: "singleItem",
    vat_cat: "STANDARD_RATED",
    selling_incl: 0,
    department: null,
    country_of_origin: "ZM",
    archive: false,
    zra_registered: false,
    created_at: now,
    updated_at: now,
    item_cd: null,
    item_cls_cd: null,
    item_ty_cd: "2",
    pkg_unit_cd: "NT",
    qty_unit_cd: "UOS",
    tax_ty_cd: "A",
    bcd: null,
    item_expr_dt: null,
    use_yn: "Y",
    digitax_id: null,
    item_number: null,
    item_status: "PENDING",
    stock_quantity: 0,
    bar_code: null,
    recommended_retail_price: null,
    ipl_category_code: null,
    tl_category_code: null,
    excise_category_code: null,
    tot_category_code: null,
    insurable: false,
    reorder_point: 0,
    min_stock: 0,
    max_stock: 0,
    cost_price: 0,
    last_count_date: null,
    image_url: null,
    environment_id: null,
    is_shared: false,
  };
}

/**
 * Local-first product insert/update. The full merged row is queued because
 * `sync_apply_op*` upserts every column it is given.
 */
export async function queueProductSave(
  storeId: string,
  product: Partial<ZraProduct> & { id: string },
  baseUpdatedAt?: string | null,
): Promise<LocalProduct> {
  const existing = await db.products.get(product.id);
  const next: LocalProduct = {
    ...productDefaults(storeId, product.id),
    ...(existing ?? {}),
    ...product,
    store_id: storeId,
    updated_at: new Date().toISOString(),
  };

  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "product",
    entityId: next.id,
    op: existing ? "update" : "insert",
    payload: { ...next } as Record<string, unknown>,
    baseUpdatedAt: baseUpdatedAt ?? existing?.updated_at ?? null,
  });

  await db.transaction("rw", db.products, async () => {
    await db.products.put(next);
  });
  await enqueueOp(op);
  void noteLocalWrite(storeId);
  return next;
}

export async function queueProductDelete(storeId: string, productId: string): Promise<void> {
  const existing = await db.products.get(productId);
  await db.products.delete(productId);

  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "product",
    entityId: productId,
    op: "delete",
    payload: { id: productId, store_id: storeId },
    baseUpdatedAt: existing?.updated_at ?? null,
  });
  await enqueueOp(op);
  void noteLocalWrite(storeId);
}

/** Sum of the local stock levels for one product (all locations). */
export async function localStockQuantity(storeId: string, productId: string): Promise<number> {
  const levels = await db.stock_levels.where({ store_id: storeId, product_id: productId }).toArray();
  return levels.reduce((sum, level) => sum + Number(level.quantity ?? 0), 0);
}

/**
 * Sets the stock for one product at one location by queueing a movement with
 * the difference. Movements are the same ledger sales use, so the server and
 * every other device converge on the same quantity without a special RPC.
 */
export async function setProductStock(
  storeId: string,
  productId: string,
  locationId: string,
  quantity: number,
): Promise<void> {
  const target = Number.isFinite(quantity) ? quantity : 0;
  const level = await db.stock_levels
    .where({ store_id: storeId, product_id: productId, location_id: locationId })
    .first();
  const current = Number(level?.quantity ?? 0);
  const delta = target - current;
  if (delta === 0) return;

  const now = new Date().toISOString();
  const levelId = level?.id ?? newId();
  await db.transaction("rw", db.stock_levels, db.products, async () => {
    await db.stock_levels.put({
      id: levelId,
      store_id: storeId,
      product_id: productId,
      location_id: locationId,
      quantity: target,
      updated_at: now,
    });
    const product = await db.products.get(productId);
    if (product) {
      await db.products.update(productId, {
        stock_quantity: Number(product.stock_quantity ?? 0) + delta,
        updated_at: now,
      });
    }
  });

  const movementId = newId();
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "stock_movement",
      entityId: movementId,
      op: "insert",
      payload: {
        id: movementId,
        product_id: productId,
        location_id: locationId,
        delta,
        reason: "adjustment",
        device_id: getDeviceId(),
      },
    }),
  );
  void noteLocalWrite(storeId);
}

/** Finds an active location from the local cache (used when offline). */
export async function firstActiveLocationId(storeId: string): Promise<string | null> {
  const rows = await db.locations.where({ store_id: storeId }).toArray();
  const active = rows.filter((l) => l.is_active).sort((a, b) => a.name.localeCompare(b.name));
  return active[0]?.id ?? null;
}

export async function readDepartments(storeId: string): Promise<LocalDepartment[]> {
  const rows = await db.departments.where({ store_id: storeId }).toArray();
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function refreshDepartments(storeId: string): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  const { data, error } = await supabase.from("departments").select("*").eq("store_id", storeId);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as LocalDepartment[]).map((d) => ({ ...d, store_id: storeId }));
  const pending = await pendingEntityIds("department");
  const safe = rows.filter((d) => !pending.has(d.id));
  if (safe.length > 0) await db.departments.bulkPut(safe);
  return rows.length;
}

export async function queueDepartmentSave(
  storeId: string,
  department: { id: string; name: string },
): Promise<void> {
  const existing = await db.departments.get(department.id);
  const now = new Date().toISOString();
  const next: LocalDepartment = {
    id: department.id,
    store_id: storeId,
    name: department.name,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  await db.departments.put(next);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "department",
      entityId: next.id,
      op: existing ? "update" : "insert",
      payload: { ...next } as Record<string, unknown>,
    }),
  );
  void noteLocalWrite(storeId);
}

export async function queueDepartmentDelete(storeId: string, departmentId: string): Promise<void> {
  await db.departments.delete(departmentId);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "department",
      entityId: departmentId,
      op: "delete",
      payload: { id: departmentId, store_id: storeId },
    }),
  );
  void noteLocalWrite(storeId);
}

export async function queueMenuItemSave(storeId: string, item: Partial<MenuItem> & { id: string }): Promise<LocalMenuItem> {
  const existing = await db.menu_items.get(item.id);
  const now = new Date().toISOString();
  const next: LocalMenuItem = {
    name: "Item",
    description: null,
    price: 0,
    cost_price: 0,
    category_id: null,
    vat_cat: "STANDARD_RATED",
    plu: item.id,
    bar_code: null,
    image_url: null,
    prep_time_mins: 0,
    default_course: "none",
    allergens: null,
    calories: null,
    is_available: true,
    sort_order: 0,
    location_id: null,
    zra_product_id: null,
    created_at: now,
    ...(existing ?? {}),
    ...item,
    id: item.id,
    store_id: storeId,
    updated_at: now,
  } as LocalMenuItem;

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
  return next;
}

export async function queueMenuItemDelete(storeId: string, itemId: string): Promise<void> {
  await db.menu_items.delete(itemId);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "menu_item",
      entityId: itemId,
      op: "delete",
      payload: { id: itemId, store_id: storeId },
    }),
  );
  void noteLocalWrite(storeId);
}

export async function queueMenuCategorySave(
  storeId: string,
  category: Partial<MenuCategory> & { id: string },
): Promise<LocalMenuCategory> {
  const existing = await db.menu_categories.get(category.id);
  const now = new Date().toISOString();
  const next: LocalMenuCategory = {
    name: "Category",
    sort_order: 0,
    is_active: true,
    location_id: null,
    created_at: now,
    ...(existing ?? {}),
    ...category,
    id: category.id,
    store_id: storeId,
    updated_at: now,
  } as LocalMenuCategory;

  await db.menu_categories.put(next);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "menu_category",
      entityId: next.id,
      op: existing ? "update" : "insert",
      payload: { ...next } as Record<string, unknown>,
    }),
  );
  void noteLocalWrite(storeId);
  return next;
}

export async function queueMenuCategoryDelete(storeId: string, categoryId: string): Promise<void> {
  await db.menu_categories.delete(categoryId);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "menu_category",
      entityId: categoryId,
      op: "delete",
      payload: { id: categoryId, store_id: storeId },
    }),
  );
  void noteLocalWrite(storeId);
}

export async function queueTableSave(storeId: string, table: Partial<RestaurantTable> & { id: string }): Promise<void> {
  const existing = await db.restaurant_tables.get(table.id);
  const now = new Date().toISOString();
  const next: LocalTable = {
    table_number: "T?",
    seats: 2,
    section: null,
    status: "available",
    is_active: true,
    location_id: null,
    created_at: now,
    ...(existing ?? {}),
    ...table,
    id: table.id,
    store_id: storeId,
    updated_at: now,
  } as LocalTable;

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

import { db, newId, type LocalDepartment, type LocalMenuItem, type LocalProduct, type LocalTable } from "../db";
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

  await db.transaction("rw", db.menu_categories, db.menu_items, async () => {
    await db.menu_categories.bulkPut(categories as any);
    await db.menu_items.bulkPut(items as any);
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
  if (rows.length > 0) await db.restaurant_tables.bulkPut(rows);

  // Read path only: see refreshProducts — re-queueing server rows caused a loop.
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
  if (rows.length > 0) await db.departments.bulkPut(rows);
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
    id: item.id,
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
    updated_at: now,
    ...(existing ?? {}),
    ...item,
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
    id: category.id,
    name: "Category",
    sort_order: 0,
    is_active: true,
    location_id: null,
    created_at: now,
    updated_at: now,
    ...(existing ?? {}),
    ...category,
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
  const next: LocalTable = {
    id: table.id,
    table_number: "T?",
    seats: 2,
    section: null,
    status: "available",
    is_active: true,
    location_id: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...(existing ?? {}),
    ...table,
    store_id: storeId,
    updated_at: new Date().toISOString(),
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

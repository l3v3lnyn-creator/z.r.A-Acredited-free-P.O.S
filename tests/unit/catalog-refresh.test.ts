import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const STORE = "store-1";

const remote = vi.hoisted(() => ({
  products: [] as any[],
  locations: [] as any[],
  levels: [] as any[],
}));

vi.mock("../../src/lib/supabase", () => {
  const makeQuery = (data: unknown[]) => {
    const promise = Promise.resolve({ data, error: null });
    const chain: any = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.then = (onFulfilled: any, onRejected: any) => promise.then(onFulfilled, onRejected);
    chain.catch = (onRejected: any) => promise.catch(onRejected);
    chain.finally = (onFinally: any) => promise.finally(onFinally);
    return chain;
  };

  return {
    supabase: {
      from(table: string) {
        const rows =
          table === "zra_products"
            ? remote.products
            : table === "inventory_locations"
              ? remote.locations
              : remote.levels;
        return makeQuery(rows);
      },
    },
  };
});

import { db } from "../../src/lib/db";
import { refreshProducts } from "../../src/lib/repo/catalog";

function product(id: string) {
  return {
    id,
    store_id: STORE,
    plu: id,
    name: id,
    type: "singleItem",
    vat_cat: "STANDARD_RATED",
    selling_incl: 10,
    department: "Groceries",
    country_of_origin: "ZM",
    archive: false,
    zra_registered: false,
    item_status: "ACTIVE",
    stock_quantity: 0,
    reorder_point: 0,
    min_stock: 0,
    max_stock: 0,
    cost_price: 0,
    is_service: false,
    is_shared: true,
  };
}

function level(id: string, productId: string) {
  return { id, store_id: STORE, product_id: productId, location_id: "loc-1", quantity: 1 };
}

beforeEach(async () => {
  remote.products = [];
  remote.locations = [];
  remote.levels = [];
  await db.products.clear();
  await db.stock_levels.clear();
  await db.outbox.clear();
});

describe("refreshProducts reconciliation", () => {
  it("removes local products the server no longer lists, with their stock rows", async () => {
    remote.products = [product("keep")];
    remote.levels = [level("level-keep", "keep")];

    await db.products.bulkPut([product("keep"), product("stale")] as any);
    await db.stock_levels.bulkPut([level("level-keep", "keep"), level("level-stale", "stale")] as any);

    const count = await refreshProducts(STORE);

    expect(count).toBe(1);
    expect(await db.products.get("keep")).toBeTruthy();
    expect(await db.products.get("stale")).toBeUndefined();
    expect(await db.stock_levels.get("level-stale")).toBeUndefined();
  });

  it("keeps a local product that still has an unsynced change", async () => {
    remote.products = [];

    await db.products.put(product("pending") as any);
    await db.outbox.put({
      op_id: "op-1",
      store_id: STORE,
      entity: "product",
      entity_id: "pending",
      status: "pending",
      attempts: 0,
      payload: {},
      created_at: new Date().toISOString(),
      next_attempt_at: 0,
    } as any);

    await refreshProducts(STORE);

    expect(await db.products.get("pending")).toBeTruthy();
  });

  it("removes a stock row whose product row has already gone", async () => {
    remote.products = [product("keep")];

    await db.products.put(product("keep") as any);
    await db.stock_levels.put(level("level-orphan", "deleted-product") as any);

    await refreshProducts(STORE);

    expect(await db.stock_levels.get("level-orphan")).toBeUndefined();
  });
});

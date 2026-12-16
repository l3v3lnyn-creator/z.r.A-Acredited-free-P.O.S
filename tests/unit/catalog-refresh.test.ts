import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalProduct, LocalStockLevel, OutboxOp } from "../../src/lib/db";

const STORE = "store-1";

const remote = vi.hoisted(() => ({
  products: [] as unknown[],
  locations: [] as unknown[],
  levels: [] as unknown[],
}));

interface RemoteResult {
  data: unknown[];
  error: null;
}

interface QueryChain {
  select(): QueryChain;
  eq(): QueryChain;
  then<TResult1 = RemoteResult, TResult2 = never>(
    onFulfilled?: ((value: RemoteResult) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2>;
  catch<TResult = never>(
    onRejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null,
  ): Promise<RemoteResult | TResult>;
  finally(onFinally?: (() => void) | null): Promise<RemoteResult>;
}

vi.mock("../../src/lib/supabase", () => {
  const makeQuery = (data: unknown[]): QueryChain => {
    const promise = Promise.resolve<RemoteResult>({ data, error: null });
    const chain: QueryChain = {
      select: () => chain,
      eq: () => chain,
      then: (onFulfilled, onRejected) => promise.then(onFulfilled, onRejected),
      catch: (onRejected) => promise.catch(onRejected),
      finally: (onFinally) => promise.finally(onFinally ?? undefined),
    };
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

function product(id: string): LocalProduct {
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
  } as unknown as LocalProduct;
}

function level(id: string, productId: string): LocalStockLevel {
  return {
    id,
    store_id: STORE,
    product_id: productId,
    location_id: "loc-1",
    quantity: 1,
    updated_at: new Date().toISOString(),
  };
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

    await db.products.bulkPut([product("keep"), product("stale")]);
    await db.stock_levels.bulkPut([level("level-keep", "keep"), level("level-stale", "stale")]);

    const count = await refreshProducts(STORE);

    expect(count).toBe(1);
    expect(await db.products.get("keep")).toBeTruthy();
    expect(await db.products.get("stale")).toBeUndefined();
    expect(await db.stock_levels.get("level-stale")).toBeUndefined();
  });

  it("keeps a local product that still has an unsynced change", async () => {
    remote.products = [];

    await db.products.put(product("pending"));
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
    } as unknown as OutboxOp);

    await refreshProducts(STORE);

    expect(await db.products.get("pending")).toBeTruthy();
  });

  it("removes a stock row whose product row has already gone", async () => {
    remote.products = [product("keep")];

    await db.products.put(product("keep"));
    await db.stock_levels.put(level("level-orphan", "deleted-product"));

    await refreshProducts(STORE);

    expect(await db.stock_levels.get("level-orphan")).toBeUndefined();
  });
});

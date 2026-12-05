import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { getActiveStoreId } from "../lib/activeStore";
import { readInventory, refreshAdjustments, refreshProducts } from "../lib/repo/catalog";
import { readPurchaseOrders, refreshPurchaseOrders } from "../lib/repo/purchaseOrders";
import type {
  InventoryLocation,
  StockAdjustment,
  PurchaseOrder,
  PurchaseOrderItem,
  ZraProduct,
} from "../lib/types";
import type { ActiveLocationId } from "./useActiveLocation";

export interface InventoryRow extends ZraProduct {
  location_qty: number | null;
  total_value: number;
  stock_status: "out" | "low" | "ok" | "overstock";
}

export type LocationStockMap = Map<string, Map<string, number>>;

/**
 * Inventory reads are local-first: rows come from Dexie so the screen opens and
 * edits with no network. A successful online refresh updates the cache in the
 * background; failures never blank the screen.
 */
export function useInventory(locationId?: ActiveLocationId) {
  const [products, setProducts] = useState<InventoryRow[]>([]);
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [stockLevels, setStockLevels] = useState<LocationStockMap>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(
    (data: Awaited<ReturnType<typeof readInventory>>) => {
      const levelMap = new Map<string, number>();
      const locStockMap: LocationStockMap = new Map();
      for (const level of data.levels) {
        levelMap.set(level.product_id, (levelMap.get(level.product_id) ?? 0) + Number(level.quantity));
        if (!locStockMap.has(level.product_id)) locStockMap.set(level.product_id, new Map());
        locStockMap.get(level.product_id)!.set(level.location_id, Number(level.quantity));
      }
      setStockLevels(locStockMap);
      setLocations(data.locations as InventoryLocation[]);

      const rows = data.products.map((p) => {
        let qty: number;
        if (locationId && locationId !== "all") {
          qty = locStockMap.get(p.id)?.get(locationId) ?? 0;
        } else {
          qty = levelMap.has(p.id) ? (levelMap.get(p.id) ?? 0) : Number(p.stock_quantity);
        }
        const reorder = Number(p.reorder_point) || 0;
        const min = Number(p.min_stock) || 0;
        const max = Number(p.max_stock) || 0;
        const cost = Number(p.cost_price) || 0;
        let status: InventoryRow["stock_status"] = "ok";
        if (qty <= 0) status = "out";
        else if (reorder > 0 && qty <= reorder) status = "low";
        else if (min > 0 && qty < min) status = "low";
        else if (max > 0 && qty > max) status = "overstock";
        return {
          ...p,
          location_qty: levelMap.has(p.id) ? qty : null,
          total_value: cost * qty,
          stock_status: status,
        } as InventoryRow;
      });

      rows.sort((a, b) => a.name.localeCompare(b.name));
      setProducts(rows);
    },
    [locationId],
  );

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setProducts([]);
      setLocations([]);
      setAdjustments([]);
      setLoading(false);
      return;
    }

    setError(null);
    const cached = await readInventory(storeId, locationId ?? null);
    apply(cached);
    setAdjustments((await refreshAdjustments(storeId)) as StockAdjustment[]);
    setLoading(false);

    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    try {
      await refreshProducts(storeId);
      apply(await readInventory(storeId, locationId ?? null));
      setAdjustments((await refreshAdjustments(storeId)) as StockAdjustment[]);
    } catch (err) {
      // Keep the cached rows; only surface an error when there is nothing to show.
      if (cached.products.length === 0) {
        setError(err instanceof Error ? err.message : "Could not load inventory");
      }
    }
  }, [apply, locationId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onChange = () => void load();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [load]);

  return { products, locations, adjustments, stockLevels, loading, error, reload: load };
}

export function usePurchaseOrders() {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [items, setItems] = useState<Record<string, PurchaseOrderItem[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setOrders([]);
      setItems({});
      setLoading(false);
      return;
    }

    setError(null);
    const cached = await readPurchaseOrders(storeId);
    setOrders(cached.orders);
    setItems(cached.items);
    setLoading(false);

    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    try {
      const fresh = await refreshPurchaseOrders(storeId);
      setOrders(fresh.orders);
      setItems(fresh.items);
    } catch (err) {
      // Keep the cached orders; only surface an error when there is nothing.
      if (cached.orders.length === 0) {
        setError(err instanceof Error ? err.message : "Could not load purchase orders");
      }
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onChange = () => void load();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [load]);

  return { orders, items, loading, error, reload: load };
}

import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type {
  InventoryLocation,
  StockLevel,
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

export function useInventory(locationId?: ActiveLocationId) {
  const [products, setProducts] = useState<InventoryRow[]>([]);
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [stockLevels, setStockLevels] = useState<LocationStockMap>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [prodRes, locRes, adjRes] = await Promise.all([
      supabase.from("zra_products").select("*").eq("archive", false).order("name", { ascending: true }),
      supabase.from("inventory_locations").select("*").eq("is_active", true).order("name", { ascending: true }),
      supabase.from("stock_adjustments").select("*").order("created_at", { ascending: false }).limit(50),
    ]);
    if (prodRes.error) { setError(prodRes.error.message); setLoading(false); return; }
    if (locRes.error) { setError(locRes.error.message); setLoading(false); return; }
    if (adjRes.error) { setError(adjRes.error.message); setLoading(false); return; }

    const locs = (locRes.data as InventoryLocation[]) ?? [];
    setLocations(locs);
    setAdjustments((adjRes.data as StockAdjustment[]) ?? []);

    const prods = (prodRes.data as ZraProduct[]) ?? [];
    let levels: StockLevel[] = [];
    if (locs.length > 0) {
      const query = supabase.from("stock_levels").select("*").in("location_id", locs.map((l) => l.id));
      const { data: lvlData } = await query;
      levels = (lvlData as StockLevel[]) ?? [];
    }
    const levelMap = new Map<string, number>();
    const locStockMap: LocationStockMap = new Map();
    for (const l of levels) {
      levelMap.set(l.product_id, (levelMap.get(l.product_id) ?? 0) + Number(l.quantity));
      if (!locStockMap.has(l.product_id)) locStockMap.set(l.product_id, new Map());
      locStockMap.get(l.product_id)!.set(l.location_id, Number(l.quantity));
    }
    setStockLevels(locStockMap);

    const rows: InventoryRow[] = prods.map((p) => {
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
      return { ...p, location_qty: levelMap.has(p.id) ? qty : null, total_value: cost * qty, stock_status: status };
    });
    setProducts(rows);
    setLoading(false);
  }, [locationId]);

  useEffect(() => { load(); }, [load]);
  return { products, locations, adjustments, stockLevels, loading, error, reload: load };
}

export function usePurchaseOrders() {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [items, setItems] = useState<Record<string, PurchaseOrderItem[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [poRes, itemRes] = await Promise.all([
      supabase.from("purchase_orders").select("*").order("created_at", { ascending: false }),
      supabase.from("purchase_order_items").select("*").order("created_at", { ascending: true }),
    ]);
    if (poRes.error) { setError(poRes.error.message); setLoading(false); return; }
    if (itemRes.error) { setError(itemRes.error.message); setLoading(false); return; }
    setOrders((poRes.data as PurchaseOrder[]) ?? []);
    const map: Record<string, PurchaseOrderItem[]> = {};
    for (const it of (itemRes.data as PurchaseOrderItem[]) ?? []) {
      (map[it.purchase_order_id] ??= []).push(it);
    }
    setItems(map);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);
  return { orders, items, loading, error, reload: load };
}

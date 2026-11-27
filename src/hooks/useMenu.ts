import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { readMenu, refreshMenu } from "../lib/repo/catalog";
import type { MenuCategory, MenuItem } from "../lib/types";
import type { ActiveLocationId } from "./useActiveLocation";

/** Cache-first restaurant menu. */
export function useMenu(locationId?: ActiveLocationId) {
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setCategories([]);
      setItems([]);
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const cached = await readMenu(storeId, locationId);
      setCategories(cached.categories);
      setItems(cached.items);
      setLoading(false);

      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try {
          await refreshMenu(storeId);
          const fresh = await readMenu(storeId, locationId);
          setCategories(fresh.categories);
          setItems(fresh.items);
        } catch (err) {
          if (cached.items.length === 0) {
            setError(err instanceof Error ? err.message : "Could not load menu");
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load menu");
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [load]);

  return { categories, items, loading, error, reload: load };
}

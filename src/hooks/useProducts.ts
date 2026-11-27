import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { readProducts, refreshProducts } from "../lib/repo/catalog";
import type { ZraProduct } from "../lib/types";
import type { ActiveLocationId } from "./useActiveLocation";

/**
 * Cache-first product list. Cached rows render immediately (even offline);
 * a background refresh updates them when the network is available.
 */
export function useProducts(locationId?: ActiveLocationId) {
  const [products, setProducts] = useState<ZraProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setProducts([]);
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const cached = await readProducts(storeId, locationId);
      setProducts(cached);
      setLoading(false);

      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        try {
          await refreshProducts(storeId);
          const fresh = await readProducts(storeId, locationId);
          setProducts(fresh);
          setOffline(false);
        } catch (err) {
          setOffline(true);
          if (cached.length === 0) {
            setError(err instanceof Error ? err.message : "Could not load products");
          }
        }
      } else {
        setOffline(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load products");
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [load]);

  return { products, loading, error, offline, reload: load };
}

import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { listCustomers } from "../lib/repo/customers";
import type { LocalCustomer } from "../lib/db";

export function useCustomers(storeId?: string | null) {
  const [customers, setCustomers] = useState<LocalCustomer[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const id = storeId ?? getActiveStoreId();
    if (!id) {
      setCustomers([]);
      setLoading(false);
      return;
    }
    const rows = await listCustomers(id);
    setCustomers(rows);
    setLoading(false);
  }, [storeId]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [load]);

  return { customers, loading, reload: load };
}

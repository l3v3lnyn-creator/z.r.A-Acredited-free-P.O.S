import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { newId } from "../lib/db";
import {
  queueDepartmentDelete,
  queueDepartmentSave,
  readDepartments,
  refreshDepartments,
} from "../lib/repo/catalog";

export interface Department {
  id: string;
  store_id: string;
  name: string;
  created_at?: string;
  updated_at?: string;
}

/**
 * Local-first departments. Rows render from Dexie immediately (online or not)
 * and edits are queued for the sync engine.
 */
export function useDepartments() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setDepartments([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const cached = await readDepartments(storeId);
    setDepartments(cached);
    setLoading(false);

    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    try {
      await refreshDepartments(storeId);
      setDepartments(await readDepartments(storeId));
    } catch (err) {
      if (cached.length === 0) setError(err instanceof Error ? err.message : "Could not load departments");
    }
  }, []);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [load]);

  const addDepartment = useCallback(async (name: string): Promise<{ ok: boolean; error?: string }> => {
    const storeId = getActiveStoreId();
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: "Department name is required" };
    if (!storeId) return { ok: false, error: "No active store" };

    const id = newId();
    await queueDepartmentSave(storeId, { id, name: trimmed });
    setDepartments((prev) =>
      [...prev, { id, store_id: storeId, name: trimmed }].sort((a, b) => a.name.localeCompare(b.name)),
    );
    return { ok: true };
  }, []);

  const updateDepartment = useCallback(async (id: string, name: string): Promise<{ ok: boolean; error?: string }> => {
    const storeId = getActiveStoreId();
    const trimmed = name.trim();
    if (!trimmed) return { ok: false, error: "Department name is required" };
    if (!storeId) return { ok: false, error: "No active store" };

    await queueDepartmentSave(storeId, { id, name: trimmed });
    setDepartments((prev) =>
      prev.map((d) => (d.id === id ? { ...d, name: trimmed } : d)).sort((a, b) => a.name.localeCompare(b.name)),
    );
    return { ok: true };
  }, []);

  const deleteDepartment = useCallback(async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const storeId = getActiveStoreId();
    if (!storeId) return { ok: false, error: "No active store" };

    await queueDepartmentDelete(storeId, id);
    setDepartments((prev) => prev.filter((d) => d.id !== id));
    return { ok: true };
  }, []);

  return { departments, loading, error, reload: load, addDepartment, updateDepartment, deleteDepartment };
}

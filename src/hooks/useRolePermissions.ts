import { useCallback, useEffect, useState } from "react";
import {
  readRolePermissions,
  refreshRolePermissions,
  type RolePermissions,
} from "../lib/permissions";

/**
 * Loads the store's role permissions from Dexie first (so access rules work
 * offline) and refreshes from the server when a connection is available.
 */
export function useRolePermissions(storeId: string) {
  const [permissions, setPermissions] = useState<RolePermissions | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const local = await readRolePermissions(storeId);
    setPermissions(local);
    setLoading(false);

    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      const fresh = await refreshRolePermissions(storeId);
      setPermissions(fresh);
    }
  }, [storeId]);

  useEffect(() => {
    let alive = true;

    (async () => {
      const local = await readRolePermissions(storeId);
      if (!alive) return;
      setPermissions(local);
      setLoading(false);

      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        const fresh = await refreshRolePermissions(storeId);
        if (alive) setPermissions(fresh);
      }
    })();

    const onChange = () => {
      void refresh();
    };
    window.addEventListener("pos:data-changed", onChange);
    window.addEventListener("online", onChange);
    return () => {
      alive = false;
      window.removeEventListener("pos:data-changed", onChange);
      window.removeEventListener("online", onChange);
    };
  }, [storeId, refresh]);

  return { permissions, loading, refresh };
}

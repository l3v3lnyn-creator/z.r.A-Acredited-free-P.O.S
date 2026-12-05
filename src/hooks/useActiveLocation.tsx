import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { InventoryLocation } from "../lib/types";
import {
  hasFullLocationAccess,
  readAccessibleLocations,
  readUserLocationAccess,
  refreshLocationAccess,
} from "../lib/locationAccess";
import type { Role } from "./useAuth";

export type ActiveLocationId = string | "all";

interface ActiveLocationContextValue {
  locationId: ActiveLocationId;
  setLocationId: (id: ActiveLocationId) => void;
  locations: InventoryLocation[];
  /** True when the user may pick "All locations". */
  canViewAll: boolean;
  activeLocation: InventoryLocation | null;
  refresh: () => Promise<void>;
}

const ActiveLocationContext = createContext<ActiveLocationContextValue | null>(null);

const STORAGE_KEY = "pos.activeLocation";

export function ActiveLocationProvider({
  children,
  storeId,
  userId,
  role,
}: {
  children: ReactNode;
  storeId: string;
  userId: string;
  role: Role;
}) {
  const [locationId, setLocationIdState] = useState<ActiveLocationId>(() => {
    try { return (localStorage.getItem(STORAGE_KEY) as ActiveLocationId) ?? "all"; } catch { return "all"; }
  });
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [canViewAll, setCanViewAll] = useState(() => hasFullLocationAccess(role));

  const setLocationId = (id: ActiveLocationId) => {
    setLocationIdState(id);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* ignore */ }
  };

  const refresh = useCallback(async () => {
    const [rows, access] = await Promise.all([
      readAccessibleLocations(storeId, userId, role),
      hasFullLocationAccess(role)
        ? Promise.resolve({ allLocations: true, locationIds: [] })
        : readUserLocationAccess(storeId, userId),
    ]);

    const full = hasFullLocationAccess(role) || access.allLocations;
    setLocations(rows);
    setCanViewAll(full);

    setLocationIdState((prev) => {
      if (prev !== "all" && rows.some((row) => row.id === prev)) return prev;
      if (full) return "all";
      return rows[0]?.id ?? "all";
    });
  }, [storeId, userId, role]);

  useEffect(() => {
    let alive = true;

    (async () => {
      await refresh();
      if (!alive) return;
      // Pull the latest rules after the local render so the screen opens fast
      // and still updates when the admin changes the assignment.
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        await refreshLocationAccess(storeId);
        if (alive) await refresh();
      }
    })();

    const onChange = () => { void refresh(); };
    window.addEventListener("pos:data-changed", onChange);
    window.addEventListener("online", onChange);
    return () => {
      alive = false;
      window.removeEventListener("pos:data-changed", onChange);
      window.removeEventListener("online", onChange);
    };
  }, [refresh, storeId]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, locationId); } catch { /* ignore */ }
  }, [locationId]);

  const activeLocation = locationId === "all" ? null : locations.find((l) => l.id === locationId) ?? null;

  return (
    <ActiveLocationContext.Provider value={{ locationId, setLocationId, locations, canViewAll, activeLocation, refresh }}>
      {children}
    </ActiveLocationContext.Provider>
  );
}

export function useActiveLocation() {
  const ctx = useContext(ActiveLocationContext);
  if (!ctx) throw new Error("useActiveLocation must be used within ActiveLocationProvider");
  return ctx;
}

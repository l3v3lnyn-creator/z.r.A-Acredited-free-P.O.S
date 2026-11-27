import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { InventoryLocation } from "../lib/types";

export type ActiveLocationId = string | "all";

interface ActiveLocationContextValue {
  locationId: ActiveLocationId;
  setLocationId: (id: ActiveLocationId) => void;
  locations: InventoryLocation[];
  setLocations: (locs: InventoryLocation[]) => void;
  activeLocation: InventoryLocation | null;
}

const ActiveLocationContext = createContext<ActiveLocationContextValue | null>(null);

const STORAGE_KEY = "pos.activeLocation";

export function ActiveLocationProvider({ children }: { children: ReactNode }) {
  const [locationId, setLocationIdState] = useState<ActiveLocationId>(() => {
    try { return (localStorage.getItem(STORAGE_KEY) as ActiveLocationId) ?? "all"; } catch { return "all"; }
  });
  const [locations, setLocations] = useState<InventoryLocation[]>([]);

  const setLocationId = (id: ActiveLocationId) => {
    setLocationIdState(id);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* ignore */ }
  };

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, locationId); } catch { /* ignore */ }
  }, [locationId]);

  const activeLocation = locationId === "all" ? null : locations.find((l) => l.id === locationId) ?? null;

  return (
    <ActiveLocationContext.Provider value={{ locationId, setLocationId, locations, setLocations, activeLocation }}>
      {children}
    </ActiveLocationContext.Provider>
  );
}

export function useActiveLocation() {
  const ctx = useContext(ActiveLocationContext);
  if (!ctx) throw new Error("useActiveLocation must be used within ActiveLocationProvider");
  return ctx;
}

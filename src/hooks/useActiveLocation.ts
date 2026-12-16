import { createContext, useContext } from "react";
import type { InventoryLocation } from "../lib/types";

export type ActiveLocationId = string | "all";

export interface ActiveLocationContextValue {
  locationId: ActiveLocationId;
  setLocationId: (id: ActiveLocationId) => void;
  locations: InventoryLocation[];
  /** True when the user may pick "All locations". */
  canViewAll: boolean;
  activeLocation: InventoryLocation | null;
  refresh: () => Promise<void>;
}

export const ActiveLocationContext = createContext<ActiveLocationContextValue | null>(null);

export function useActiveLocation() {
  const ctx = useContext(ActiveLocationContext);
  if (!ctx) throw new Error("useActiveLocation must be used within ActiveLocationProvider");
  return ctx;
}

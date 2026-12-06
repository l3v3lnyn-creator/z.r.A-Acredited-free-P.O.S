import { useCallback, useEffect, useState } from "react";
import type { HeldCart } from "../lib/db";
import { listHeldCarts } from "../lib/repo/heldCarts";

/** Held carts for the active store and location, refreshed after each change. */
export function useHeldCarts(storeId: string | null, locationId: string | null) {
  const [held, setHeld] = useState<HeldCart[]>([]);

  const reload = useCallback(async () => {
    if (!storeId) {
      setHeld([]);
      return;
    }
    try {
      setHeld(await listHeldCarts(storeId, locationId));
    } catch {
      setHeld([]);
    }
  }, [storeId, locationId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { held, reload };
}

import { useCallback, useEffect, useState } from "react";
import type { LocalShiftClosure } from "../lib/db";
import { listShiftClosures } from "../lib/repo/shifts";

/** Closed shifts for the active store and location, refreshed after each close. */
export function useShiftClosures(storeId: string | null, locationId: string | null) {
  const [closures, setClosures] = useState<LocalShiftClosure[]>([]);

  const reload = useCallback(async () => {
    if (!storeId) {
      setClosures([]);
      return;
    }
    try {
      setClosures(await listShiftClosures(storeId, locationId));
    } catch {
      setClosures([]);
    }
  }, [storeId, locationId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { closures, reload };
}

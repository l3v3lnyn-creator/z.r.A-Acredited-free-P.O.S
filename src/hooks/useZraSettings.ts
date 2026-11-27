import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { readZraPublic, refreshZraPublic, type ZraPublic } from "../lib/repo/settings";

export type ZraSettings = ZraPublic;

const EMPTY: ZraSettings = {
  enabled: false,
  ready: false,
  tpin: "",
  branchId: "",
  environment: "production",
};

/** ZRA switch is cached so the register knows the mode even offline. */
export function useZraSettings() {
  const [settings, setSettings] = useState<ZraSettings>(EMPTY);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) {
      setSettings(EMPTY);
      setLoading(false);
      return;
    }

    const cached = await readZraPublic(storeId);
    setSettings(cached);
    setLoading(false);

    try {
      const fresh = await refreshZraPublic(storeId);
      setSettings(fresh);
    } catch {
      /* offline: cached value stands */
    }
  }, []);

  useEffect(() => {
    void reload();
    const onChange = () => void reload();
    window.addEventListener("pos:data-changed", onChange);
    return () => window.removeEventListener("pos:data-changed", onChange);
  }, [reload]);

  return { settings, loading, reload };
}

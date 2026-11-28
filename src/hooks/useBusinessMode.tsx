import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { readCachedConfig } from "../lib/repo/settings";
import type { OtherSettings } from "../lib/types";

export type BusinessMode = "retail" | "restaurant" | "hospitality";

const STORAGE_PREFIX = "pos.businessMode";

function storageKey(storeId: string) {
  return `${STORAGE_PREFIX}.${storeId}`;
}

function isBusinessMode(value: unknown): value is BusinessMode {
  return value === "retail" || value === "restaurant" || value === "hospitality";
}

function readStoredMode(storeId: string): BusinessMode | null {
  try {
    const stored = localStorage.getItem(storageKey(storeId));
    return isBusinessMode(stored) ? stored : null;
  } catch {
    return null;
  }
}

interface BusinessModeContextValue {
  mode: BusinessMode;
  setMode: (m: BusinessMode) => void;
  isRestaurant: boolean;
  isRetail: boolean;
  isHospitality: boolean;
}

const BusinessModeContext = createContext<BusinessModeContextValue | null>(null);

export function BusinessModeProvider({ children, storeId }: { children: ReactNode; storeId: string }) {
  const [mode, setModeState] = useState<BusinessMode>(() => readStoredMode(storeId) ?? "retail");
  const loadedStore = useRef<string | null>(null);

  // A new device has no local choice for this store. Load the mode saved in
  // that store's own settings instead of leaking another store's choice.
  useEffect(() => {
    let cancelled = false;
    loadedStore.current = null;

    const local = readStoredMode(storeId);
    if (local) {
      setModeState(local);
      loadedStore.current = storeId;
      return () => { cancelled = true; };
    }

    setModeState("retail");
    void (async () => {
      // Prefer the locally cached store settings so an offline launch keeps
      // the saved environment instead of silently reverting to retail.
      try {
        const cached = await readCachedConfig<OtherSettings>(storeId, "other_settings");
        if (cancelled) return;
        if (isBusinessMode(cached?.business_mode)) {
          setModeState(cached.business_mode);
          loadedStore.current = storeId;
          return;
        }
      } catch {
        /* ignore cache errors */
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (!cancelled) loadedStore.current = storeId;
        return;
      }

      try {
        const { data } = await supabase
          .from("other_settings")
          .select("business_mode")
          .eq("store_id", storeId)
          .maybeSingle();
        if (cancelled) return;
        const saved = (data as { business_mode?: string | null } | null)?.business_mode;
        setModeState(isBusinessMode(saved) ? saved : "retail");
        loadedStore.current = storeId;
      } catch {
        if (!cancelled) loadedStore.current = storeId;
      }
    })();

    return () => { cancelled = true; };
  }, [storeId]);

  const setMode = (m: BusinessMode) => {
    setModeState(m);
    try { localStorage.setItem(storageKey(storeId), m); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (loadedStore.current !== storeId) return;
    try { localStorage.setItem(storageKey(storeId), mode); } catch { /* ignore */ }
  }, [mode, storeId]);

  return (
    <BusinessModeContext.Provider value={{ mode, setMode, isRestaurant: mode === "restaurant", isRetail: mode === "retail", isHospitality: mode === "hospitality" }}>
      {children}
    </BusinessModeContext.Provider>
  );
}

export function useBusinessMode() {
  const ctx = useContext(BusinessModeContext);
  if (!ctx) throw new Error("useBusinessMode must be used within BusinessModeProvider");
  return ctx;
}

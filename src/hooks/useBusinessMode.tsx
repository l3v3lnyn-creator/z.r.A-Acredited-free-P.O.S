import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";

export type BuiltInBusinessMode = "retail" | "restaurant" | "hospitality" | "pharmacy" | "mechanic" | "services";
export type BusinessMode = BuiltInBusinessMode | (string & {});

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
    supabase
      .from("other_settings")
      .select("business_mode")
      .eq("store_id", storeId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        const saved = (data as { business_mode?: string | null } | null)?.business_mode;
        setModeState(isBusinessMode(saved) ? saved : "retail");
        loadedStore.current = storeId;
      });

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

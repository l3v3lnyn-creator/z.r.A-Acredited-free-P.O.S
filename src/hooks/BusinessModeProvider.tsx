import { useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { readSetting, cacheSetting } from "../lib/repo/settings";
import type { OtherSettings } from "../lib/types";
import {
  BUILT_IN_ENVS,
  BusinessModeContext,
  CUSTOM_ENVS_KEY,
  readStoredMode,
  storageKey,
  type BuiltInBusinessMode,
  type CustomEnvironment,
} from "./useBusinessMode";

export function BusinessModeProvider({ children, storeId }: { children: ReactNode; storeId: string }) {
  const [mode, setModeState] = useState<string>(() => readStoredMode(storeId) ?? "retail");
  const [customEnvironments, setCustomEnvironments] = useState<CustomEnvironment[]>([]);
  const loadedStore = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const cached = await readSetting<CustomEnvironment[]>(storeId, CUSTOM_ENVS_KEY);
        if (!cancelled && cached) setCustomEnvironments(cached);
      } catch {
        /* ignore */
      }
    })();
    return () => { cancelled = true; };
  }, [storeId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Prefer locally cached store settings so an offline launch keeps
      // the saved environment instead of silently reverting to retail.
      try {
        const cached = await readSetting<OtherSettings>(storeId, "other_settings");
        if (cancelled) return;
        if (cached?.business_mode) {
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
        setModeState(saved || "retail");
        loadedStore.current = storeId;
      } catch {
        if (!cancelled) loadedStore.current = storeId;
      }
    })();

    return () => { cancelled = true; };
  }, [storeId]);

  const setMode = (m: string) => {
    setModeState(m);
    try { localStorage.setItem(storageKey(storeId), m); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (loadedStore.current !== storeId) return;
    try { localStorage.setItem(storageKey(storeId), mode); } catch { /* ignore */ }
  }, [mode, storeId]);

  const saveCustomEnv = async (env: CustomEnvironment) => {
    const next = [...customEnvironments.filter((e) => e.id !== env.id), env];
    setCustomEnvironments(next);
    await cacheSetting(storeId, CUSTOM_ENVS_KEY, next);
  };

  const deleteCustomEnv = async (id: string) => {
    const next = customEnvironments.filter((e) => e.id !== id);
    setCustomEnvironments(next);
    await cacheSetting(storeId, CUSTOM_ENVS_KEY, next);
    if (mode === id) setMode("retail");
  };

  const getEnvMeta = (modeId: string) => {
    if (modeId in BUILT_IN_ENVS) {
      const b = BUILT_IN_ENVS[modeId as BuiltInBusinessMode];
      return {
        name: b.name,
        archetype: b.archetype,
        theme: b.theme,
        itemLabel: b.itemLabel,
        categoryLabel: b.categoryLabel,
        locationLabel: b.locationLabel,
        ticketLabel: b.ticketLabel,
      };
    }
    const custom = customEnvironments.find((e) => e.id === modeId);
    if (custom) {
      return {
        name: custom.name,
        archetype: custom.archetype,
        theme: custom.theme,
        itemLabel: custom.itemLabel,
        categoryLabel: custom.categoryLabel,
        locationLabel: custom.locationLabel,
        ticketLabel: custom.ticketLabel,
      };
    }
    return {
      name: modeId.charAt(0).toUpperCase() + modeId.slice(1),
      archetype: "retail" as BuiltInBusinessMode,
      theme: "retail" as BuiltInBusinessMode,
      itemLabel: "Item",
      categoryLabel: "Category",
      locationLabel: "Location",
      ticketLabel: "Receipt",
    };
  };

  // Determine effective archetype for boolean flags
  const currentMeta = getEnvMeta(mode);
  const archetype = currentMeta.archetype;

  return (
    <BusinessModeContext.Provider
      value={{
        mode,
        setMode,
        isRetail: archetype === "retail",
        isRestaurant: archetype === "restaurant",
        isHospitality: archetype === "hospitality",
        isPharmacy: archetype === "pharmacy",
        isMechanic: archetype === "mechanic",
        isServices: archetype === "services",
        customEnvironments,
        saveCustomEnv,
        deleteCustomEnv,
        getEnvMeta,
      }}
    >
      {children}
    </BusinessModeContext.Provider>
  );
}

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { readCachedConfig, readSetting, cacheSetting } from "../lib/repo/settings";
import type { OtherSettings } from "../lib/types";

export type BuiltInBusinessMode = "retail" | "restaurant" | "hospitality" | "pharmacy" | "mechanic" | "services";
export type BusinessMode = BuiltInBusinessMode | (string & {});

export interface CustomEnvironment {
  id: string;
  name: string;
  archetype: BuiltInBusinessMode;
  theme: BuiltInBusinessMode;
  description: string;
  itemLabel: string;
  categoryLabel: string;
  locationLabel: string;
  ticketLabel: string;
  enableBarcodes: boolean;
  enableKitchen: boolean;
  enableFloor: boolean;
  enableExpiry: boolean;
  enableJobCards: boolean;
  enableZra: boolean;
  createdAt: string;
}

const STORAGE_PREFIX = "pos.businessMode";
const CUSTOM_ENVS_KEY = "custom_environments";

function storageKey(storeId: string) {
  return `${STORAGE_PREFIX}.${storeId}`;
}

export const BUILT_IN_ENVS: Record<BuiltInBusinessMode, {
  id: BuiltInBusinessMode;
  name: string;
  subtitle: string;
  description: string;
  features: string[];
  archetype: BuiltInBusinessMode;
  theme: BuiltInBusinessMode;
  itemLabel: string;
  categoryLabel: string;
  locationLabel: string;
  ticketLabel: string;
}> = {
  retail: {
    id: "retail",
    name: "Retail & Grocery",
    subtitle: "Store / shop checkout",
    description: "A fast product-first register built for busy counters, barcode scanning, and stock control.",
    features: ["Barcode checkout", "Stock control", "Departments"],
    archetype: "retail",
    theme: "retail",
    itemLabel: "Product",
    categoryLabel: "Department",
    locationLabel: "Location",
    ticketLabel: "Receipt",
  },
  restaurant: {
    id: "restaurant",
    name: "Restaurant & Dining",
    subtitle: "Table service & kitchen",
    description: "A service-first workflow that keeps dining tables, course routing, and kitchen tickets moving.",
    features: ["Table service", "Kitchen display", "Course routing"],
    archetype: "restaurant",
    theme: "restaurant",
    itemLabel: "Menu item",
    categoryLabel: "Category",
    locationLabel: "Table",
    ticketLabel: "Order",
  },
  hospitality: {
    id: "hospitality",
    name: "Hospitality & Lodging",
    subtitle: "Hotels, lodges & venues",
    description: "A guest-first workspace with front desk, room & floor spaces, service display, and room service.",
    features: ["Front desk", "Floor service", "Room service"],
    archetype: "hospitality",
    theme: "hospitality",
    itemLabel: "Service item",
    categoryLabel: "Category",
    locationLabel: "Space / Room",
    ticketLabel: "Guest order",
  },
  pharmacy: {
    id: "pharmacy",
    name: "Pharmacy & Medical",
    subtitle: "Chemist & health clinic",
    description: "Designed for drug dispensaries with prescription notes, batch/expiry alerts, and dosage guidelines.",
    features: ["Batch / Expiry tracking", "Prescription orders", "Drug categories"],
    archetype: "pharmacy",
    theme: "pharmacy",
    itemLabel: "Medicine / Product",
    categoryLabel: "Therapeutic Class",
    locationLabel: "Shelf / Counter",
    ticketLabel: "Prescription",
  },
  mechanic: {
    id: "mechanic",
    name: "Auto Repair & Workshop",
    subtitle: "Garages & service centers",
    description: "Job-card workflow for mechanics with parts vs labor tracking, VIN/registration notes, and technician assignment.",
    features: ["Job cards & VINs", "Parts vs Labor", "Service bays"],
    archetype: "mechanic",
    theme: "mechanic",
    itemLabel: "Part / Labor",
    categoryLabel: "System / Group",
    locationLabel: "Service Bay",
    ticketLabel: "Job Card",
  },
  services: {
    id: "services",
    name: "Salon & Professional Services",
    subtitle: "Salons, spas & consultants",
    description: "Appointment-friendly service catalog, staff allocation, duration tracking, and client billing.",
    features: ["Service duration", "Staff allocation", "Client history"],
    archetype: "services",
    theme: "services",
    itemLabel: "Service",
    categoryLabel: "Service Category",
    locationLabel: "Station / Chair",
    ticketLabel: "Service Booking",
  },
};

function readStoredMode(storeId: string): string | null {
  try {
    const stored = localStorage.getItem(storageKey(storeId));
    return stored ? stored : null;
  } catch {
    return null;
  }
}

interface BusinessModeContextValue {
  mode: string;
  setMode: (m: string) => void;
  isRetail: boolean;
  isRestaurant: boolean;
  isHospitality: boolean;
  isPharmacy: boolean;
  isMechanic: boolean;
  isServices: boolean;
  customEnvironments: CustomEnvironment[];
  saveCustomEnv: (env: CustomEnvironment) => Promise<void>;
  deleteCustomEnv: (id: string) => Promise<void>;
  getEnvMeta: (modeId: string) => {
    name: string;
    archetype: BuiltInBusinessMode;
    itemLabel: string;
    categoryLabel: string;
    locationLabel: string;
    ticketLabel: string;
  };
}

const BusinessModeContext = createContext<BusinessModeContextValue | null>(null);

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
    loadedStore.current = null;

    const local = readStoredMode(storeId);
    if (local) {
      setModeState(local);
      loadedStore.current = storeId;
      return () => { cancelled = true; };
    }

    setModeState("retail");
    void (async () => {
      try {
        const cached = await readCachedConfig<OtherSettings>(storeId, "other_settings");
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

export function useBusinessMode() {
  const ctx = useContext(BusinessModeContext);
  if (!ctx) throw new Error("useBusinessMode must be used within BusinessModeProvider");
  return ctx;
}

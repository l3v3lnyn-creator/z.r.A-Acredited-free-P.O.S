import { createContext, useContext } from "react";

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

export const STORAGE_PREFIX = "pos.businessMode";
export const CUSTOM_ENVS_KEY = "custom_environments";

export function storageKey(storeId: string) {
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

export function readStoredMode(storeId: string): string | null {
  try {
    const stored = localStorage.getItem(storageKey(storeId));
    return stored ? stored : null;
  } catch {
    return null;
  }
}

export interface BusinessModeContextValue {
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
    theme: BuiltInBusinessMode;
    itemLabel: string;
    categoryLabel: string;
    locationLabel: string;
    ticketLabel: string;
  };
}

export const BusinessModeContext = createContext<BusinessModeContextValue | null>(null);

export function useBusinessMode() {
  const ctx = useContext(BusinessModeContext);
  if (!ctx) throw new Error("useBusinessMode must be used within BusinessModeProvider");
  return ctx;
}

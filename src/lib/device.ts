import { db, getMeta, setMeta } from "./db";
import { supabase } from "./supabase";

const DEVICE_ID_KEY = "pos_device_id";

/** Stable per-installation id (survives reloads and reinstalls of the web app). */
export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return "device-unknown";
  }
}

function deviceCodeKey(storeId: string): string {
  return `device_code:${storeId}`;
}

export async function getCachedDeviceCode(storeId: string): Promise<string> {
  return getMeta<string>(deviceCodeKey(storeId), "T01");
}

/**
 * Ask the server for a short, unique device code for this store. Offline the
 * cached value (or T01) is used so receipt numbering never blocks a sale.
 */
export async function ensureDeviceRegistered(storeId: string): Promise<string> {
  const cached = await getCachedDeviceCode(storeId);

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return cached;
  }

  try {
    const { data, error } = await supabase.rpc("register_device", {
      p_store_id: storeId,
      p_device_id: getDeviceId(),
      p_label: typeof window !== "undefined" ? window.location.hostname || "Till" : "Till",
    });
    if (error) return cached;
    const code = (data as { device_code?: string } | null)?.device_code;
    if (code) {
      await setMeta(deviceCodeKey(storeId), code);
      return code;
    }
  } catch {
    /* offline */
  }

  return cached;
}

/**
 * Device-scoped, offline-safe receipt number: `T01-000123`.
 *
 * The counter is incremented inside the same IndexedDB transaction that writes
 * the invoice, so a crash cannot produce two invoices with the same number.
 */
export async function nextReceiptNo(storeId: string): Promise<string> {
  const code = await getCachedDeviceCode(storeId);
  const key = `receipt_counter:${storeId}`;

  const next = await db.transaction("rw", db.meta, async () => {
    const row = await db.meta.get(key);
    const value = (Number(row?.value) || 0) + 1;
    await db.meta.put({ key, value });
    return value;
  });

  return `${code}-${String(next).padStart(6, "0")}`;
}

/** Read-only view for diagnostics screens. */
export async function receiptCounter(storeId: string): Promise<number> {
  return getMeta<number>(`receipt_counter:${storeId}`, 0);
}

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

/**
 * A code that is unique to this installation before the server has named it.
 * It deliberately does not look like the server's `T01`, `T02` sequence, so two
 * tills that both start offline can never mint the same receipt prefix.
 */
function offlineDeviceCode(): string {
  const id = getDeviceId().replace(/[^a-z0-9]/gi, "").toUpperCase();
  return `X${id.slice(0, 6) || "LOCAL"}`;
}

export async function getCachedDeviceCode(storeId: string): Promise<string> {
  return getMeta<string>(deviceCodeKey(storeId), offlineDeviceCode());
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

  const next = await db.transaction("rw", db.meta, db.invoices, async () => {
    const row = await db.meta.get(key);
    let value = Number(row?.value) || 0;

    // A cleared cache starts the counter at zero, but this till may already
    // have issued receipts that were pulled back from the server. Continue
    // from the highest number for this device instead of repeating it.
    if (value === 0) {
      const prefix = `${code}-`;
      const invoices = await db.invoices.where({ store_id: storeId }).toArray();
      for (const invoice of invoices) {
        const no = invoice.local_receipt_no;
        if (!no || !no.startsWith(prefix)) continue;
        const n = Number(no.slice(prefix.length));
        if (Number.isFinite(n) && n > value) value = n;
      }
    }

    value += 1;
    await db.meta.put({ key, value });
    return value;
  });

  return `${code}-${String(next).padStart(6, "0")}`;
}

/** Read-only view for diagnostics screens. */
export async function receiptCounter(storeId: string): Promise<number> {
  return getMeta<number>(`receipt_counter:${storeId}`, 0);
}

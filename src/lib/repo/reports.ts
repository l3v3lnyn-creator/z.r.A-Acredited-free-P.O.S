import { db } from "../db";
import type { CashTransaction, ZraInvoice, ZraProduct } from "../types";

/**
 * Offline readers for the report screens. These return whatever the local
 * Dexie cache holds, so Dashboard / Sales / Management / Inventory can render
 * even when the machine has no network.
 */

export async function localInvoices(
  storeId: string,
  opts: { since?: Date | null; until?: Date | null; locationId?: string | null } = {},
): Promise<ZraInvoice[]> {
  const rows = await db.invoices.where({ store_id: storeId }).toArray();
  const since = opts.since ? opts.since.getTime() : null;
  const until = opts.until ? opts.until.getTime() : null;
  return (rows as unknown as (ZraInvoice & { deleted_at?: string | null })[])
    .filter((i) => !i.deleted_at)
    .filter((i) => {
      const t = new Date(i.created_at as string).getTime();
      if (since !== null && t < since) return false;
      if (until !== null && t > until) return false;
      if (opts.locationId && opts.locationId !== "all" && i.location_id !== opts.locationId) return false;
      return true;
    })
    .sort((a, b) => new Date(b.created_at as string).getTime() - new Date(a.created_at as string).getTime());
}

export async function localProducts(storeId: string): Promise<ZraProduct[]> {
  const rows = await db.products.where({ store_id: storeId }).toArray();
  const levels = await db.stock_levels.where({ store_id: storeId }).toArray();
  const byProduct = new Map<string, number>();
  for (const l of levels) byProduct.set(l.product_id, (byProduct.get(l.product_id) ?? 0) + Number(l.quantity));
  return rows
    .filter((p) => !p.archive)
    .map((p) => {
      const qty = byProduct.get(p.id);
      return qty === undefined ? (p as unknown as ZraProduct) : ({ ...p, stock_quantity: qty } as unknown as ZraProduct);
    });
}

export async function localCashTransactions(
  storeId: string,
  opts: { since?: Date | null; until?: Date | null; locationId?: string | null } = {},
): Promise<CashTransaction[]> {
  const rows = await db.cash_transactions.where({ store_id: storeId }).toArray();
  const since = opts.since ? opts.since.getTime() : null;
  const until = opts.until ? opts.until.getTime() : null;
  return (rows as unknown as CashTransaction[]).filter((c) => {
    const t = new Date(c.created_at as string).getTime();
    if (since !== null && t < since) return false;
    if (until !== null && t > until) return false;
    if (opts.locationId && opts.locationId !== "all" && c.location_id !== opts.locationId) return false;
    return true;
  });
}

export async function localLocations(storeId: string) {
  return db.locations.where({ store_id: storeId }).toArray();
}

export async function localStockLevels(storeId: string) {
  return db.stock_levels.where({ store_id: storeId }).toArray();
}

/** True when a Supabase failure was caused by the network, not by the server. */
export function isOfflineError(message: string | undefined | null): boolean {
  if (!message) return false;
  return /fetch|network|load failed|timeout|offline|failed to send/i.test(message);
}

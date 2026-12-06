import { db, newId, type HeldCart } from "../db";
import type { ZraProduct } from "../types";

export interface HeldCartLine {
  product: ZraProduct;
  qty: number;
}

/**
 * Carts parked on this till.
 *
 * Holds are deliberately device-local: they belong to the counter where they
 * were parked and must work with no network. A hold stores a snapshot of the
 * cart so a price or catalogue change cannot corrupt it mid-service.
 */
export async function listHeldCarts(storeId: string, locationId: string | null): Promise<HeldCart[]> {
  const rows = await db.held_carts.where({ store_id: storeId }).toArray();
  return rows
    .filter((row) => !locationId || row.location_id === null || row.location_id === locationId)
    .sort((a, b) => b.created_at - a.created_at);
}

export async function holdCart(
  storeId: string,
  locationId: string | null,
  lines: HeldCartLine[],
  label: string,
): Promise<HeldCart> {
  const held: HeldCart = {
    id: newId(),
    store_id: storeId,
    location_id: locationId,
    label,
    created_at: Date.now(),
    lines,
  };
  await db.held_carts.put(held);
  return held;
}

export async function deleteHeldCart(id: string): Promise<void> {
  await db.held_carts.delete(id);
}

export function heldCartTotal(held: HeldCart): number {
  return held.lines.reduce((sum, line) => sum + Number(line.product.selling_incl) * line.qty, 0);
}

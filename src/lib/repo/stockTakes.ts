import { db, newId, type LocalStockTake, type LocalStockTakeLine } from "../db";
import { adjustStock } from "./catalog";
import { logAudit } from "../audit";

/**
 * Stock-take sessions. A snapshot of the system quantity is taken when the
 * session starts; the user enters counted quantities on the till, and posting
 * turns every non-zero variance into a normal `count_correction` movement, so
 * the existing stock history and sync path stay authoritative.
 */

export interface StockTakeSnapshot {
  take: LocalStockTake;
  lines: LocalStockTakeLine[];
}

function reference(now: Date): string {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  return `ST-${stamp}-${newId().slice(0, 4).toUpperCase()}`;
}

export async function listStockTakes(storeId: string, limit = 30): Promise<LocalStockTake[]> {
  const rows = await db.stock_takes.where({ store_id: storeId }).toArray();
  return rows
    .sort((a, b) => b.started_at.localeCompare(a.started_at))
    .slice(0, limit);
}

export async function createStockTake(
  storeId: string,
  locationId: string | null,
  note?: string | null,
): Promise<StockTakeSnapshot> {
  const now = new Date();
  const startedAt = now.toISOString();

  const products = (await db.products.where({ store_id: storeId }).toArray())
    .filter((p) => !p.archive)
    .sort((a, b) => a.name.localeCompare(b.name));

  const levels = locationId
    ? await db.stock_levels.where({ store_id: storeId, location_id: locationId }).toArray()
    : [];
  const byProduct = new Map<string, number>();
  for (const level of levels) {
    byProduct.set(level.product_id, (byProduct.get(level.product_id) ?? 0) + Number(level.quantity));
  }

  const take: LocalStockTake = {
    id: newId(),
    store_id: storeId,
    location_id: locationId,
    reference: reference(now),
    status: "open",
    note: note?.trim() || null,
    started_at: startedAt,
    posted_at: null,
    updated_at: startedAt,
  };

  const lines: LocalStockTakeLine[] = products.map((p) => {
    const systemQty = locationId
      ? Number(byProduct.get(p.id) ?? 0)
      : Number(p.stock_quantity ?? 0);
    return {
      id: newId(),
      store_id: storeId,
      stock_take_id: take.id,
      product_id: p.id,
      product_name: p.name,
      system_qty: systemQty,
      counted_qty: null,
      variance: 0,
      updated_at: startedAt,
    };
  });

  await db.transaction("rw", db.stock_takes, db.stock_take_lines, async () => {
    await db.stock_takes.put(take);
    if (lines.length > 0) await db.stock_take_lines.bulkPut(lines);
  });

  await logAudit({
    storeId,
    action: "stock.take",
    entity: "stock_take",
    entityId: take.id,
    summary: `Started ${take.reference} with ${lines.length} product(s)`,
    details: { locationId, lines: lines.length },
  });

  return { take, lines };
}

export async function readStockTake(storeId: string, id: string): Promise<StockTakeSnapshot | null> {
  const take = await db.stock_takes.get(id);
  if (!take || take.store_id !== storeId) return null;
  const lines = await db.stock_take_lines.where({ stock_take_id: id }).toArray();
  lines.sort((a, b) => a.product_name.localeCompare(b.product_name));
  return { take, lines };
}

/** Save entered counts. An empty value clears the count (variance 0). */
export async function saveStockTakeCounts(
  storeId: string,
  id: string,
  counts: Record<string, number | null>,
): Promise<StockTakeSnapshot | null> {
  const snapshot = await readStockTake(storeId, id);
  if (!snapshot || snapshot.take.status !== "open") return snapshot;

  const now = new Date().toISOString();
  const lines = snapshot.lines.map((line) => {
    if (!(line.id in counts)) return line;
    const raw = counts[line.id];
    const counted = raw === null || !Number.isFinite(raw) ? null : Number(raw);
    return {
      ...line,
      counted_qty: counted,
      variance: counted === null ? 0 : Number((counted - line.system_qty).toFixed(3)),
      updated_at: now,
    };
  });

  await db.transaction("rw", db.stock_take_lines, db.stock_takes, async () => {
    await db.stock_take_lines.bulkPut(lines);
    await db.stock_takes.update(id, { updated_at: now });
  });

  return { take: { ...snapshot.take, updated_at: now }, lines };
}

export async function deleteStockTake(storeId: string, id: string): Promise<void> {
  const snapshot = await readStockTake(storeId, id);
  if (!snapshot || snapshot.take.status !== "open") return;
  await db.transaction("rw", db.stock_takes, db.stock_take_lines, async () => {
    await db.stock_take_lines.where({ stock_take_id: id }).delete();
    await db.stock_takes.delete(id);
  });
  await logAudit({
    storeId,
    action: "stock.take",
    entity: "stock_take",
    entityId: id,
    summary: `Discarded ${snapshot.take.reference}`,
  });
}

/**
 * Apply every counted variance to stock, then close the session. Lines left
 * uncounted are ignored, so a partial count is safe.
 */
export async function postStockTake(storeId: string, id: string): Promise<{ adjusted: number; units: number }> {
  const snapshot = await readStockTake(storeId, id);
  if (!snapshot) throw new Error("Stock take not found");
  if (snapshot.take.status === "posted") throw new Error("This stock take is already posted");

  let adjusted = 0;
  let units = 0;
  for (const line of snapshot.lines) {
    if (line.counted_qty === null) continue;
    const delta = Number((line.counted_qty - line.system_qty).toFixed(3));
    if (Math.abs(delta) < 0.0005) continue;
    await adjustStock(storeId, {
      productId: line.product_id,
      locationId: snapshot.take.location_id,
      delta,
      reason: "count_correction",
      notes: `Stock take ${snapshot.take.reference}`,
      reference: snapshot.take.reference,
    });
    adjusted += 1;
    units += Math.abs(delta);
  }

  const now = new Date().toISOString();
  await db.stock_takes.update(id, { status: "posted", posted_at: now, updated_at: now });

  await logAudit({
    storeId,
    action: "stock.take",
    entity: "stock_take",
    entityId: id,
    summary: `Posted ${snapshot.take.reference} · ${adjusted} line(s), ${units.toFixed(2)} unit(s) variance`,
    details: { adjusted, units },
  });

  return { adjusted, units };
}

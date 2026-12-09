import { db, newId, type LocalShiftClosure } from "../db";
import { getDeviceId } from "../device";
import { enqueueOp, makeOp } from "../sync/queue";
import { noteLocalWrite } from "../sync/engine";
import { logAudit } from "../audit";

/**
 * Close a shift on this till.
 *
 * The record is written to Dexie first and queued, so the cashier can count the
 * drawer and close the shift with no network. The background sync uploads it
 * when the connection returns.
 */
export async function closeShift(
  storeId: string,
  input: Omit<LocalShiftClosure, "id" | "sync_state" | "updated_at">,
): Promise<LocalShiftClosure> {
  const row: LocalShiftClosure = {
    ...input,
    id: newId(),
    sync_state: "pending",
    updated_at: new Date().toISOString(),
  };

  await db.shift_closures.put(row);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "shift_closure",
      entityId: row.id,
      op: "insert",
      payload: {
        id: row.id,
        location_id: row.location_id,
        cashier_name: row.cashier_name,
        shift_date: row.shift_date,
        opened_at: row.opened_at,
        closed_at: row.closed_at,
        opening_float: row.opening_float,
        cash_sales: row.cash_sales,
        pay_in: row.pay_in,
        pay_out: row.pay_out,
        expenses: row.expenses,
        expected_cash: row.expected_cash,
        counted_cash: row.counted_cash,
        variance: row.variance,
        note: row.note,
        created_at_client: row.closed_at,
      },
    }),
  );
  void noteLocalWrite(storeId);
  await logAudit({
    storeId,
    action: "shift.close",
    entity: "shift_closure",
    entityId: row.id,
    summary: `Closed shift ${row.shift_date} · variance ${row.variance.toFixed(2)}`,
    details: {
      counted: row.counted_cash,
      expected: row.expected_cash,
      variance: row.variance,
      note: row.note,
    },
  });
  return row;
}

export async function listShiftClosures(
  storeId: string,
  locationId: string | null,
): Promise<LocalShiftClosure[]> {
  const rows = await db.shift_closures.where({ store_id: storeId }).toArray();
  return rows
    .filter((row) => !locationId || row.location_id === null || row.location_id === locationId)
    .sort((a, b) => b.closed_at.localeCompare(a.closed_at));
}

import { db, newId, type LocalCashTransaction } from "../db";
import { getDeviceId } from "../device";
import { enqueueOp, makeOp } from "../sync/queue";
import { noteLocalWrite } from "../sync/engine";
import type { CashTxType } from "../types";

/**
 * Cash movement (pay in / pay out / expense). Writes to Dexie first and queues
 * a `cash_tx` op so the form works on a till with no network.
 */
export async function queueCashTransaction(
  storeId: string,
  input: {
    type: CashTxType;
    amount: number;
    category: string;
    description: string;
    reference?: string | null;
    locationId?: string | null;
    createdBy?: string | null;
  },
): Promise<LocalCashTransaction> {
  const now = new Date().toISOString();
  const row: LocalCashTransaction = {
    id: newId(),
    store_id: storeId,
    type: input.type,
    amount: input.amount,
    category: input.category,
    description: input.description,
    reference: input.reference ?? null,
    location_id: input.locationId ?? null,
    created_by: input.createdBy ?? null,
    created_at: now,
    updated_at: now,
  };

  await db.cash_transactions.put(row);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "cash_tx",
      entityId: row.id,
      op: "insert",
      payload: {
        id: row.id,
        type: row.type,
        amount: row.amount,
        category: row.category,
        description: row.description,
        reference: row.reference,
        location_id: row.location_id,
        created_at: row.created_at,
      },
    }),
  );
  void noteLocalWrite(storeId);
  return row;
}

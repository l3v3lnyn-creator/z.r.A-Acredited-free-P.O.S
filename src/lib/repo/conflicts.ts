import { db, type ConflictRow, type LocalProduct, type OutboxEntity } from "../db";
import { supabase } from "../supabase";
import { getDeviceId } from "../device";
import { enqueueOp, makeOp } from "../sync/queue";
import { noteLocalWrite } from "../sync/engine";

/**
 * Open merge conflicts, newest first. The push engine records one when the
 * server refuses an update because the row changed after this till last read it.
 */
export async function listOpenConflicts(storeId: string): Promise<ConflictRow[]> {
  const rows = await db.conflicts.where({ store_id: storeId }).toArray();
  return rows
    .filter((row) => row.resolved_at === null)
    .sort((a, b) => b.created_at - a.created_at);
}

async function finish(conflict: ConflictRow): Promise<void> {
  await db.conflicts.update(conflict.id, { resolved_at: Date.now() });
  const ops = await db.outbox.where({ store_id: conflict.store_id }).toArray();
  for (const op of ops) {
    if (
      op.entity === conflict.entity &&
      op.entity_id === conflict.entity_id &&
      op.status === "conflict"
    ) {
      await db.outbox.update(op.op_id, { status: "done" });
    }
  }
}

/** Force this till's version through, even though the server moved first. */
export async function resolveKeepLocal(conflict: ConflictRow): Promise<void> {
  const payload = (conflict.local ?? {}) as Record<string, unknown>;
  await enqueueOp(
    makeOp({
      storeId: conflict.store_id,
      deviceId: getDeviceId(),
      entity: conflict.entity as OutboxEntity,
      entityId: conflict.entity_id,
      op: "update",
      payload,
    }),
  );
  await finish(conflict);
  void noteLocalWrite(conflict.store_id);
}

/** Throw away the local edit and take the row the server already has. */
export async function resolveUseServer(conflict: ConflictRow): Promise<void> {
  if (conflict.entity === "product") {
    const { data, error } = await supabase
      .from("zra_products")
      .select("*")
      .eq("id", conflict.entity_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) {
      await db.products.put(data as unknown as LocalProduct);
    }
  }
  await finish(conflict);
  void noteLocalWrite(conflict.store_id);
}

import { db, newId } from "../db";
import { supabase } from "../supabase";
import { claimBatch, markConflict, markDone, markFailed, markInflight } from "./queue";

export interface PushResult {
  pushed: number;
  failed: number;
  offline: boolean;
  error?: string;
}

interface ServerOpResult {
  op_id: string;
  status: string;
  server_id?: string;
  server_updated_at?: string;
  error?: string;
}

async function applyLocalSuccess(storeId: string, entity: string, entityId: string, result: ServerOpResult): Promise<void> {
  const ts = result.server_updated_at ?? new Date().toISOString();
  const patch = { updated_at: ts } as Record<string, unknown>;

  if (entity === "invoice") {
    await db.invoices.update(entityId, { ...patch, sync_state: "synced" });
  } else if (entity === "customer") {
    await db.customers.update(entityId, patch);
  } else if (entity === "product") {
    await db.products.update(entityId, patch);
  } else if (entity === "menu_item") {
    await db.menu_items.update(entityId, patch);
  } else if (entity === "menu_category") {
    await db.menu_categories.update(entityId, patch);
  } else if (entity === "table") {
    await db.restaurant_tables.update(entityId, patch);
  } else if (entity === "location") {
    await db.locations.update(entityId, patch);
  } else if (entity === "setting") {
    // Settings are cached by table name, not row id, so locate the cached row
    // whose value carries this id and stamp it with the server timestamp.
    const rows = await db.settings.where({ store_id: storeId }).toArray();
    for (const row of rows) {
      const value = row.value as { id?: string } | null;
      if (value && value.id === entityId) {
        const nextValue = { ...value, updated_at: ts };
        // The server is unique per store, so it may already own this row with
        // a different id. Adopt the canonical id so later edits keep updating
        // the same record instead of creating another one.
        if (result.server_id) nextValue.id = result.server_id;
        await db.settings.put({ ...row, value: nextValue });
      }
    }
  }
}

export async function pushOnce(storeId: string, deviceId: string, limit = 50): Promise<PushResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { pushed: 0, failed: 0, offline: true };
  }

  const batch = await claimBatch(storeId, limit);
  if (batch.length === 0) return { pushed: 0, failed: 0, offline: false };

  await markInflight(batch);

  let data: unknown;
  try {
    const res = await supabase.rpc("sync_push", {
      p_store_id: storeId,
      p_device_id: deviceId,
      p_ops: batch.map((op) => ({
        op_id: op.op_id,
        entity: op.entity,
        entity_id: op.entity_id,
        op: op.op,
        payload: op.payload,
        base_updated_at: op.base_updated_at,
      })),
    });

    if (res.error) {
      const message = res.error.message ?? "Sync failed";
      // Network drops AND "server not ready" (missing function / 404) are both
      // transient: retry soon instead of backing off for minutes.
      const offline = /fetch|network|failed to send|timeout|abort|signal is aborted|could not find the function|pgrst202|404|schema cache/i.test(message);
      for (const op of batch) {
        if (offline) {
          await db.outbox.update(op.op_id, { status: "pending", next_attempt_at: Date.now() + 5_000 });
        } else {
          await markFailed(op.op_id, message, op.attempts + 1);
        }
      }
      return { pushed: 0, failed: offline ? 0 : batch.length, offline, error: message };
    }

    data = res.data;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network error";
    for (const op of batch) {
      await db.outbox.update(op.op_id, { status: "pending", next_attempt_at: Date.now() + 5_000 });
    }
    return { pushed: 0, failed: 0, offline: true, error: message };
  }

  const results = (Array.isArray(data) ? data : []) as ServerOpResult[];
  const byId = new Map(batch.map((op) => [op.op_id, op]));
  let pushed = 0;
  let failed = 0;

  for (const result of results) {
    const op = byId.get(result.op_id);
    if (!op) continue;

    if (result.status === "applied" || result.status === "duplicate") {
      await applyLocalSuccess(storeId, op.entity, op.entity_id, result);
      await markDone([op.op_id]);
      pushed += 1;
      continue;
    }

    if (result.status === "conflict") {
      await db.conflicts.put({
        id: newId(),
        store_id: storeId,
        entity: op.entity,
        entity_id: op.entity_id,
        local: op.payload,
        server: null,
        reason: result.error ?? "Changed on the server",
        created_at: Date.now(),
        resolved_at: null,
      });
      await markConflict(op.op_id, result.error ?? "Conflict");
      failed += 1;
      continue;
    }

    await markFailed(op.op_id, result.error ?? "Rejected by server", op.attempts + 1);
    failed += 1;
  }

  const answered = new Set(results.map((r) => r.op_id));
  for (const op of batch) {
    if (!answered.has(op.op_id)) {
      await db.outbox.update(op.op_id, { status: "pending", next_attempt_at: Date.now() + 5_000 });
    }
  }

  return { pushed, failed, offline: false };
}

export async function problemCount(storeId: string): Promise<{ failed: number; conflicts: number }> {
  const [failed, conflicts] = await Promise.all([
    db.outbox.where({ store_id: storeId, status: "failed" }).count(),
    db.conflicts.where({ store_id: storeId }).filter((c) => c.resolved_at === null).count(),
  ]);
  return { failed, conflicts };
}

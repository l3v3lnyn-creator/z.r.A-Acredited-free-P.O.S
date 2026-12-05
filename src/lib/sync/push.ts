import { db, newId, type OutboxOp } from "../db";
import { supabase } from "../supabase";
import {
  claimBatch,
  markConflict,
  markDone,
  markFailed,
  markInflight,
  markQuarantined,
} from "./queue";
import { validateOp } from "./validate";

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

async function applyLocalSuccess(entity: string, entityId: string, result: ServerOpResult): Promise<void> {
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
  } else if (entity === "department") {
    await db.departments.update(entityId, patch);
  } else if (entity === "table") {
    await db.restaurant_tables.update(entityId, patch);
  } else if (entity === "restaurant_order") {
    await db.restaurant_orders.update(entityId, { ...patch, sync_state: "synced" });
  } else if (entity === "restaurant_order_item") {
    await db.restaurant_order_items.update(entityId, patch);
  } else if (entity === "list") {
    // Cached row id is `${table}:${row.id}`; the op knows the table.
    const row = await db.settings_lists.get(entityId).catch(() => undefined);
    if (row) await db.settings_lists.put({ ...row, updated_at: ts, data: { ...row.data, updated_at: ts } });
  }
}

export async function pushOnce(storeId: string, deviceId: string, limit = 50): Promise<PushResult> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { pushed: 0, failed: 0, offline: true };
  }

  const claimed = await claimBatch(storeId, limit);
  if (claimed.length === 0) return { pushed: 0, failed: 0, offline: false };

  // Validate and JSON-sanitise before touching the network. Ops that can never
  // succeed are quarantined so they stop blocking the queue behind them.
  const batch: OutboxOp[] = [];
  const sanitised: string[] = [];
  let quarantined = 0;
  for (const op of claimed) {
    const verdict = validateOp(op);
    if (!verdict.ok) {
      console.warn(`[sync] quarantined ${op.entity}/${op.op_id}: ${verdict.reason}`);
      await markQuarantined(op.op_id, verdict.reason);
      quarantined += 1;
      continue;
    }
    if (verdict.changes.length > 0) {
      sanitised.push(`${op.entity}/${op.op_id}: ${verdict.changes.join(", ")}`);
    }
    batch.push(verdict.op);
  }

  // One summary line per batch instead of one per op: a 50-op batch used to
  // write 50 warnings when every payload carried the same harmless field.
  if (sanitised.length > 0) {
    console.warn(
      `[sync] sanitised ${sanitised.length} op(s): ${sanitised.slice(0, 3).join(" | ")}${sanitised.length > 3 ? " …" : ""}`,
    );
  }

  if (batch.length === 0) {
    return {
      pushed: 0,
      failed: quarantined,
      offline: false,
      error: quarantined ? "Some queued changes have invalid data and were skipped" : undefined,
    };
  }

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
      await applyLocalSuccess(op.entity, op.entity_id, result);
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

  return { pushed, failed: failed + quarantined, offline: false };
}

export async function problemCount(storeId: string): Promise<{ failed: number; conflicts: number }> {
  const [failed, conflicts] = await Promise.all([
    db.outbox.where("[store_id+status]").equals([storeId, "failed"]).count(),
    db.conflicts.where({ store_id: storeId }).filter((c) => c.resolved_at === null).count(),
  ]);
  return { failed, conflicts };
}

import { db, newId, type OutboxEntity, type OutboxOp } from "../db";

export interface NewOpInput {
  storeId: string;
  deviceId: string;
  entity: OutboxEntity;
  entityId: string;
  op?: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  baseUpdatedAt?: string | null;
  dependsOn?: string[];
}

export function makeOp(input: NewOpInput): OutboxOp {
  return {
    op_id: newId(),
    store_id: input.storeId,
    entity: input.entity,
    entity_id: input.entityId,
    op: input.op ?? "insert",
    payload: input.payload,
    base_updated_at: input.baseUpdatedAt ?? null,
    depends_on: input.dependsOn ?? [],
    status: "pending",
    attempts: 0,
    next_attempt_at: 0,
    last_error: null,
    created_at: Date.now(),
    device_id: input.deviceId,
  };
}

export async function enqueueOps(ops: OutboxOp[]): Promise<void> {
  if (ops.length === 0) return;
  await db.outbox.bulkPut(ops);
}

export async function enqueueOp(op: OutboxOp): Promise<void> {
  await db.outbox.put(op);
}

/**
 * Pick the next batch in dependency order. An op is only eligible when every
 * op it depends on is already done or is included earlier in this batch.
 */
export async function claimBatch(storeId: string, limit = 50): Promise<OutboxOp[]> {
  const now = Date.now();
  const byStatus = (status: OutboxOp["status"]) =>
    db.outbox.where("[store_id+status]").equals([storeId, status]);

  // Only the rows that could be sent are materialised; the `done` set is read
  // as keys so a day of finished ops does not load full payloads.
  const [pending, failed, doneIds] = await Promise.all([
    byStatus("pending").toArray(),
    byStatus("failed").toArray(),
    byStatus("done").primaryKeys(),
  ]);
  const done = new Set(doneIds.map(String));

  const candidates = [...pending, ...failed]
    .filter((o) => o.next_attempt_at <= now)
    .sort((a, b) => a.created_at - b.created_at);

  const batch: OutboxOp[] = [];
  const included = new Set<string>();

  for (const op of candidates) {
    const ready = op.depends_on.every((d) => done.has(d) || included.has(d));
    if (!ready) continue;
    batch.push(op);
    included.add(op.op_id);
    if (batch.length >= limit) break;
  }

  return batch;
}

export async function markInflight(ops: OutboxOp[]): Promise<void> {
  await db.transaction("rw", db.outbox, async () => {
    for (const op of ops) {
      await db.outbox.update(op.op_id, { status: "inflight", attempts: op.attempts + 1 });
    }
  });
}

export async function markDone(opIds: string[]): Promise<void> {
  if (opIds.length === 0) return;
  await db.transaction("rw", db.outbox, async () => {
    for (const id of opIds) {
      await db.outbox.update(id, { status: "done", last_error: null, next_attempt_at: 0 });
    }
  });
}

export async function markFailed(opId: string, error: string, attempts: number): Promise<void> {
  const delay = backoffMs(attempts);
  await db.outbox.update(opId, {
    status: "failed",
    last_error: error,
    next_attempt_at: Date.now() + delay,
  });
}

/** Attempt count reserved for ops that can never succeed. */
export const QUARANTINE_ATTEMPTS = 999;

/**
 * Terminal failure. The op stays in the outbox for inspection, but
 * `wakeFailedOps` skips it so a poison payload cannot loop forever.
 */
export async function markQuarantined(opId: string, reason: string): Promise<void> {
  await db.outbox.update(opId, {
    status: "failed",
    last_error: `Quarantined: ${reason}`,
    attempts: QUARANTINE_ATTEMPTS,
    next_attempt_at: Date.now() + 24 * 60 * 60 * 1000,
  });
}

export async function markConflict(opId: string, error: string): Promise<void> {
  await db.outbox.update(opId, { status: "conflict", last_error: error });
}

/**
 * Make failed ops eligible for an immediate retry. Called when the network
 * returns, the app starts, or the user taps "Sync now" — a fresh chance for
 * anything that previously failed (e.g. while the server was unreachable).
 */
export async function wakeFailedOps(storeId: string): Promise<void> {
  const failed = await db.outbox
    .where("[store_id+status]")
    .equals([storeId, "failed"])
    .toArray();
  // Quarantined ops are left alone: their payload is known to be invalid, so
  // retrying only burns a round-trip on every sync.
  const retryable = failed.filter((op) => op.attempts < QUARANTINE_ATTEMPTS);
  if (retryable.length === 0) return;
  await db.transaction("rw", db.outbox, async () => {
    for (const op of retryable) {
      await db.outbox.update(op.op_id, { next_attempt_at: 0 });
    }
  });
}

/** Reset ops left inflight by a crash so they are retried on next start. */
export async function recoverInflight(storeId: string): Promise<void> {
  const stuck = await db.outbox
    .where("[store_id+status]")
    .equals([storeId, "inflight"])
    .toArray();
  if (stuck.length === 0) return;
  await db.transaction("rw", db.outbox, async () => {
    for (const op of stuck) {
      await db.outbox.update(op.op_id, { status: "pending", next_attempt_at: 0 });
    }
  });
}

export function backoffMs(attempts: number): number {
  const steps = [2_000, 5_000, 15_000, 60_000, 300_000, 900_000];
  const base = steps[Math.min(Math.max(attempts - 1, 0), steps.length - 1)];
  const jitter = base * 0.2 * (Math.random() * 2 - 1);
  return Math.max(1_000, Math.round(base + jitter));
}

/** Drop completed ops older than a day to keep the outbox small. */
export async function pruneDone(storeId: string): Promise<void> {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  await db.outbox
    .where({ store_id: storeId })
    .filter((o) => o.status === "done" && o.created_at < cutoff)
    .delete();
}

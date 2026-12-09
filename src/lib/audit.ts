import { db, newId, type AuditAction, type LocalAuditEvent } from "./db";
import { getActiveStoreId } from "./activeStore";

interface Actor {
  id: string | null;
  name: string | null;
  role: string | null;
}

let actor: Actor = { id: null, name: null, role: null };

/** Set once by the app shell so every audit row carries the signed-in person. */
export function setAuditActor(next: Actor): void {
  actor = next;
}

export function currentAuditActor(): Actor {
  return actor;
}

export interface AuditInput {
  action: AuditAction;
  entity: string;
  entityId?: string | null;
  summary: string;
  storeId?: string | null;
  details?: Record<string, unknown> | null;
}

/**
 * Append one audit row. Never throws and never blocks the action being
 * recorded: if the write fails the sale/refund/stock change still completes.
 */
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    const storeId = input.storeId ?? getActiveStoreId();
    if (!storeId) return;

    const row: LocalAuditEvent = {
      id: newId(),
      store_id: storeId,
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: actor.role,
      action: input.action,
      entity: input.entity,
      entity_id: input.entityId ?? null,
      summary: input.summary,
      details: input.details ? JSON.stringify(input.details) : null,
      created_at: new Date().toISOString(),
    };
    await db.audit_events.put(row);
  } catch {
    /* audit is best-effort */
  }
}

export async function listAuditEvents(
  storeId: string,
  opts: { limit?: number; action?: AuditAction | "all" } = {},
): Promise<LocalAuditEvent[]> {
  const limit = Math.min(Math.max(opts.limit ?? 300, 1), 2000);
  let rows: LocalAuditEvent[];
  try {
    rows = await db.audit_events
      .where("[store_id+created_at]")
      .between([storeId, ""], [storeId, "\uffff"])
      .reverse()
      .limit(limit * 2)
      .toArray();
  } catch {
    rows = (await db.audit_events.where({ store_id: storeId }).toArray())
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  const filtered = opts.action && opts.action !== "all"
    ? rows.filter((r) => r.action === opts.action)
    : rows;
  return filtered.slice(0, limit);
}

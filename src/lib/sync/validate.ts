import { z } from "zod";
import type { OutboxOp } from "../db";
import { OUTBOX_ENTITIES } from "./entities";
import { sanitizeForWire } from "./wire";

/**
 * Last line of defence between the local database and the wire.
 *
 * Two failure modes used to be silent:
 *  - `JSON.stringify` throws on BigInt and on circular structures, which made a
 *    single bad payload abort a whole push batch.
 *  - A `setting` op with an unknown `table` is rejected by the server forever,
 *    so the op retried on every sync and never drained.
 *
 * `sanitizeForWire` makes payloads JSON-safe, and `validateOp` rejects ops that
 * cannot ever succeed so the queue can quarantine them instead of looping.
 */

/** Config tables the server's `setting` entity accepts (see sync_apply_op_v2). */
export const CONFIG_TABLES = [
  "company_settings",
  "other_settings",
  "printer_settings",
  "zra_config",
  "mobile_money_config",
] as const;

export type ConfigTableName = (typeof CONFIG_TABLES)[number];

const wireEnvelope = z.object({
  op_id: z.string().min(1),
  entity: z.enum(OUTBOX_ENTITIES),
  entity_id: z.string().min(1),
  op: z.enum(["insert", "update", "delete"]),
  payload: z.record(z.string(), z.unknown()),
  base_updated_at: z.string().nullable().optional(),
});

const settingPayload = z.object({
  table: z.enum(CONFIG_TABLES),
  data: z.record(z.string(), z.unknown()),
});

export type OpValidation =
  | { ok: true; op: OutboxOp; changes: string[] }
  | { ok: false; reason: string };

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length ? issue.path.join(".") : "(root)"}: ${issue.message}`)
    .join("; ");
}

/**
 * Checks one outbox op and returns a wire-safe copy.
 *
 * Envelope problems (missing ids, unknown entity, bad op verb) and malformed
 * `setting` payloads can never succeed server-side, so the caller quarantines
 * them. Everything else is accepted with its payload sanitised.
 */
export function validateOp(op: OutboxOp): OpValidation {
  const envelope = wireEnvelope.safeParse({
    op_id: op.op_id,
    entity: op.entity,
    entity_id: op.entity_id,
    op: op.op,
    payload: op.payload,
    base_updated_at: op.base_updated_at,
  });

  if (!envelope.success) {
    return { ok: false, reason: `invalid outbox envelope (${describeIssues(envelope.error)})` };
  }

  const sanitized = sanitizeForWire(op.payload);
  const payload = (sanitized.value ?? {}) as Record<string, unknown>;

  if (op.entity === "setting" && op.op !== "delete") {
    const setting = settingPayload.safeParse(payload);
    if (!setting.success) {
      return { ok: false, reason: `invalid setting payload (${describeIssues(setting.error)})` };
    }
  }

  return { ok: true, op: { ...op, payload }, changes: sanitized.changes };
}

import { z } from "zod";
import { OUTBOX_ENTITIES, type OutboxOp } from "../db";

/**
 * Last line of defence between the local database and the wire.
 *
 * Two failure modes used to be silent:
 *  - `JSON.stringify` throws on BigInt and on circular structures, which made a
 *    single bad payload abort a whole push batch ("Failed to fetch" in the UI).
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

export interface SanitizeReport {
  value: unknown;
  /** Human-readable notes about anything that had to be rewritten. */
  changes: string[];
}

/**
 * Returns a JSON-safe copy of `input`: drops functions/symbols/undefined keys,
 * turns non-finite numbers and circular references into null, and converts
 * BigInt to a string. Never throws.
 */
export function sanitizeForWire(
  input: unknown,
  path = "$",
  seen = new WeakSet<object>(),
): SanitizeReport {
  const changes: string[] = [];

  const walk = (value: unknown, at: string): unknown => {
    if (value === null) return null;

    switch (typeof value) {
      case "string":
      case "boolean":
        return value;
      case "number":
        if (!Number.isFinite(value)) {
          changes.push(`${at}: non-finite number -> null`);
          return null;
        }
        return value;
      case "bigint":
        changes.push(`${at}: bigint -> string`);
        return String(value);
      case "undefined":
      case "function":
      case "symbol":
        changes.push(`${at}: ${typeof value} removed`);
        return undefined;
      default:
        break;
    }

    if (value instanceof Date) return value.toISOString();

    if (Array.isArray(value)) {
      if (seen.has(value)) {
        changes.push(`${at}: circular reference -> null`);
        return null;
      }
      seen.add(value);
      const out = value.map((item, index) => {
        const next = walk(item, `${at}[${index}]`);
        return next === undefined ? null : next;
      });
      seen.delete(value);
      return out;
    }

    if (typeof value === "object") {
      const source = value as Record<string, unknown>;
      if (seen.has(source)) {
        changes.push(`${at}: circular reference -> null`);
        return null;
      }
      seen.add(source);
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(source)) {
        const next = walk(item, `${at}.${key}`);
        if (next !== undefined) out[key] = next;
      }
      seen.delete(source);
      return out;
    }

    // Anything left (e.g. a boxed primitive) has no JSON representation.
    changes.push(`${at}: unsupported value -> null`);
    return null;
  };

  return { value: walk(input, path), changes };
}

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

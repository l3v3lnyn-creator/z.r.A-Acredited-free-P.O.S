export interface SanitizeReport {
  value: unknown;
  /** Human-readable notes about anything that had to be rewritten. */
  changes: string[];
}

/**
 * Returns a JSON-safe copy of `input`: drops functions/symbols/undefined keys,
 * turns non-finite numbers and circular references into null, and converts
 * BigInt to a string. Never throws.
 *
 * `JSON.stringify` throws on BigInt and on cycles, which used to abort an
 * entire sync batch; this keeps one bad field from taking down the queue.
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
        // Normal in partial updates: the key is simply not sent.
        return undefined;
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

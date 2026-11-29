import { db, type LocalLocation } from "../db";
import { supabase } from "../supabase";
import { getDeviceId } from "../device";
import { enqueueOp, makeOp } from "../sync/queue";
import { noteLocalWrite } from "../sync/engine";

/**
 * Configuration tables that live one-row-per-store in Postgres but are cached
 * in IndexedDB under the same key the sync puller uses (`db.settings`).
 */
export type ConfigTable =
  | "zra_config"
  | "mobile_money_config"
  | "company_settings"
  | "printer_settings"
  | "other_settings";

export async function readCachedConfig<T>(storeId: string, table: ConfigTable): Promise<T | null> {
  if (!storeId) return null;
  const row = await db.settings.get([storeId, table]);
  return row ? (row.value as T) : null;
}

export async function cacheConfig(storeId: string, table: ConfigTable, value: unknown): Promise<void> {
  if (!storeId) return;
  await db.settings.put({
    key: table,
    store_id: storeId,
    value,
    updated_at: new Date().toISOString(),
  });
}

export async function readCachedLocations(storeId: string): Promise<LocalLocation[]> {
  if (!storeId) return [];
  const rows = await db.locations.where("store_id").equals(storeId).toArray();
  return rows
    .filter((row) => row.is_active !== false)
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

/**
 * Saves a configuration row locally first and queues an outbox op, so the save
 * succeeds with no network and reaches Supabase on the next sync. Returns the
 * row that should be held in component state.
 */
export async function saveConfigRow<T extends { id?: string | null }>(
  storeId: string,
  table: ConfigTable,
  data: T,
): Promise<T & { id: string; store_id: string }> {
  const id = data.id || crypto.randomUUID();
  const row = { ...data, id, store_id: storeId } as T & { id: string; store_id: string };
  await cacheConfig(storeId, table, row);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "setting",
      entityId: id,
      op: "update",
      payload: { table, data: row },
    }),
  );
  void noteLocalWrite(storeId);
  return row;
}

/** Best-effort server refresh; never throws, so callers can stay offline-safe. */
export async function fetchConfigRow<T>(table: ConfigTable): Promise<T | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const { data, error } = await supabase
    .from(table)
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as T;
}

/** Strips server-managed timestamps before a row is written to the outbox. */
export function withoutTimestamps<T extends object>(
  row: T,
): Omit<T, "created_at" | "updated_at"> {
  const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  delete copy.created_at;
  delete copy.updated_at;
  return copy as Omit<T, "created_at" | "updated_at">;
}

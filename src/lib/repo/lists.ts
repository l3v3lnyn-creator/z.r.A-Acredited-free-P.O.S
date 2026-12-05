import { db, newId, type LocalListRecord, type LocalListRow } from "../db";
import { getDeviceId } from "../device";
import { supabase } from "../supabase";
import { makeOp, enqueueOp } from "../sync/queue";
import { noteLocalWrite } from "../sync/engine";

/**
 * Small reference lists that live in Settings: table groups, kitchen displays,
 * courses, modifier groups and payment methods. They used to be written straight
 * to PostgREST, so adding a table group on an offline till failed with
 * "TypeError: Failed to fetch". They now live in Dexie and queue a generic
 * `list` op whose payload names the target table.
 */
export const LIST_TABLES = [
  "restaurant_table_groups",
  "restaurant_kitchen_displays",
  "restaurant_courses",
  "restaurant_modifier_groups",
  "restaurant_payment_methods",
] as const;

export type ListTable = (typeof LIST_TABLES)[number];

const cacheKey = (table: ListTable, id: string) => `${table}:${id}`;

async function pendingListIds(storeId: string): Promise<Set<string>> {
  const ops = await db.outbox.where({ store_id: storeId }).filter((op) => op.entity === "list").toArray();
  return new Set(
    ops.filter((op) => op.status !== "done" && op.status !== "conflict").map((op) => op.entity_id),
  );
}

export async function readListRows<T extends LocalListRow>(storeId: string, table: ListTable): Promise<T[]> {
  const rows = await db.settings_lists.where({ store_id: storeId, table }).toArray();
  return rows
    .map((r) => r.data)
    .sort((a, b) => {
      const order = Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0);
      if (order !== 0) return order;
      return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
    }) as T[];
}

/**
 * Pulls the list from the server and caches it. Any row with a queued local
 * edit keeps its local version; a failed request returns the cache instead of
 * throwing, so Settings never blanks out.
 */
export async function refreshListRows<T extends LocalListRow>(storeId: string, table: ListTable): Promise<T[]> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return readListRows<T>(storeId, table);

  const { data, error } = await supabase
    .from(table)
    .select("*")
    .eq("store_id", storeId)
    .order("created_at", { ascending: true });

  if (error) return readListRows<T>(storeId, table);

  const pending = await pendingListIds(storeId);
  const rows = ((data ?? []) as LocalListRow[]).map((row) => ({
    ...row,
    store_id: storeId,
  }));
  const safe = rows.filter((row) => !pending.has(cacheKey(table, row.id)));

  if (safe.length > 0) {
    await db.settings_lists.bulkPut(
      safe.map<LocalListRecord>((row) => ({
        id: cacheKey(table, row.id),
        table,
        store_id: storeId,
        updated_at: String(row.updated_at ?? new Date().toISOString()),
        data: row,
      })),
    );
  }
  return readListRows<T>(storeId, table);
}

export async function queueListSave(
  storeId: string,
  table: ListTable,
  row: Record<string, unknown> & { id?: string | null },
): Promise<LocalListRow & { id: string }> {
  const id = row.id || newId();
  const key = cacheKey(table, id);
  const existing = await db.settings_lists.get(key);
  const now = new Date().toISOString();
  const next = {
    ...(existing?.data ?? {}),
    ...row,
    id,
    store_id: storeId,
    updated_at: now,
  } as unknown as LocalListRow;
  if (!next.created_at) next.created_at = now;

  await db.settings_lists.put({
    id: key,
    table,
    store_id: storeId,
    updated_at: now,
    data: next,
  });
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "list",
      entityId: key,
      op: existing ? "update" : "insert",
      payload: { ...next, table },
    }),
  );
  void noteLocalWrite(storeId);
  return next as LocalListRow & { id: string };
}

export async function queueListDelete(storeId: string, table: ListTable, id: string): Promise<void> {
  const key = cacheKey(table, id);
  await db.settings_lists.delete(key);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "list",
      entityId: key,
      op: "delete",
      payload: { table, id },
    }),
  );
  void noteLocalWrite(storeId);
}

/** Pull-side path: cache one server row without queueing anything. */
export async function cacheListRow(table: ListTable, row: Record<string, unknown> & { id: string; store_id: string }): Promise<void> {
  await db.settings_lists.put({
    id: cacheKey(table, row.id),
    table,
    store_id: row.store_id,
    updated_at: String(row.updated_at ?? new Date().toISOString()),
    data: row as LocalListRow,
  });
}

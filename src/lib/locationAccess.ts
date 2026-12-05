import { db, newId, type LocalLocation, type LocalLocationAccessRow, type LocalLocationAccessSetting } from "./db";
import { getDeviceId } from "./device";
import { supabase } from "./supabase";
import { isOnline, noteLocalWrite } from "./sync/engine";
import { makeOp, enqueueOp } from "./sync/queue";
import type { Role } from "../hooks/useAuth";

/**
 * Per-user location access.
 *
 * Admins choose either "all locations" or a specific list. The rules are
 * cached in Dexie so a cashier's switcher is filtered while offline, and an
 * assignment edited offline is queued as a `location_access` outbox op.
 */
export interface UserLocationAccess {
  allLocations: boolean;
  locationIds: string[];
}

const settingKey = (storeId: string, userId: string) => `${storeId}:${userId}`;
const rowKey = (storeId: string, userId: string, locationId: string) =>
  `${storeId}:${userId}:${locationId}`;

export function hasFullLocationAccess(role: Role): boolean {
  return role === "admin" || role === "manager";
}

/** Current cached rule for one user. Missing settings means "all locations". */
export async function readUserLocationAccess(
  storeId: string,
  userId: string,
): Promise<UserLocationAccess> {
  const setting = await db.location_access_settings
    .where({ store_id: storeId, user_id: userId })
    .first();
  const rows = await db.location_access
    .where({ store_id: storeId, user_id: userId })
    .toArray();
  return {
    allLocations: setting?.all_locations ?? true,
    locationIds: Array.from(new Set(rows.map((row) => row.location_id))),
  };
}

/** Cached rules for every user in a store (used by the Users table). */
export async function readStoreLocationAccess(
  storeId: string,
): Promise<Map<string, UserLocationAccess>> {
  const [settings, rows] = await Promise.all([
    db.location_access_settings.where({ store_id: storeId }).toArray(),
    db.location_access.where({ store_id: storeId }).toArray(),
  ]);

  const result = new Map<string, UserLocationAccess>();
  for (const setting of settings) {
    result.set(setting.user_id, {
      allLocations: setting.all_locations,
      locationIds: [],
    });
  }
  for (const row of rows) {
    const current = result.get(row.user_id) ?? { allLocations: false, locationIds: [] };
    current.locationIds.push(row.location_id);
    result.set(row.user_id, current);
  }
  return result;
}

async function pendingAccessUserIds(storeId: string): Promise<Set<string>> {
  const ops = await db.outbox.where("entity").equals("location_access").toArray();
  return new Set(
    ops
      .filter((op) => op.store_id === storeId && op.status !== "done" && op.status !== "conflict")
      .map((op) => op.entity_id),
  );
}

/**
 * Pulls the server copy into Dexie. Users with an unsynced local assignment are
 * skipped so the queued edit is not overwritten.
 */
export async function refreshLocationAccess(storeId: string): Promise<void> {
  if (!isOnline()) return;

  let settings: LocalLocationAccessSetting[] = [];
  let rows: LocalLocationAccessRow[] = [];
  try {
    const [settingsRes, rowsRes] = await Promise.all([
      supabase.from("location_access_settings").select("*").eq("store_id", storeId),
      supabase.from("location_access").select("*").eq("store_id", storeId),
    ]);
    if (settingsRes.error || rowsRes.error) return;
    settings = (settingsRes.data ?? []) as LocalLocationAccessSetting[];
    rows = (rowsRes.data ?? []) as LocalLocationAccessRow[];
  } catch {
    return;
  }

  const pending = await pendingAccessUserIds(storeId);

  await db.transaction(
    "rw",
    db.location_access_settings,
    db.location_access,
    async () => {
      await db.location_access_settings
        .where({ store_id: storeId })
        .filter((row) => !pending.has(row.user_id))
        .delete();
      await db.location_access
        .where({ store_id: storeId })
        .filter((row) => !pending.has(row.user_id))
        .delete();

      if (settings.length > 0) {
        await db.location_access_settings.bulkPut(
          settings.map((row) => ({ ...row, store_id: storeId })),
        );
      }
      if (rows.length > 0) {
        await db.location_access.bulkPut(rows.map((row) => ({ ...row, store_id: storeId })));
      }
    },
  );
}

/**
 * Saves an assignment locally and queues it. `allLocations = true` clears the
 * explicit rows; `false` replaces them with the chosen list.
 */
export async function saveUserLocationAccess(
  storeId: string,
  userId: string,
  access: UserLocationAccess,
): Promise<void> {
  const now = new Date().toISOString();
  const existing = await db.location_access_settings
    .where({ store_id: storeId, user_id: userId })
    .first();

  const setting: LocalLocationAccessSetting = {
    id: existing?.id ?? settingKey(storeId, userId),
    store_id: storeId,
    user_id: userId,
    all_locations: access.allLocations,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };

  const uniqueIds = Array.from(new Set(access.locationIds.filter(Boolean)));
  const rows: LocalLocationAccessRow[] = access.allLocations
    ? []
    : uniqueIds.map((locationId) => ({
        id: rowKey(storeId, userId, locationId),
        store_id: storeId,
        user_id: userId,
        location_id: locationId,
        created_at: now,
        updated_at: now,
      }));

  await db.transaction(
    "rw",
    db.location_access_settings,
    db.location_access,
    async () => {
      await db.location_access_settings.put(setting);
      await db.location_access.where({ store_id: storeId, user_id: userId }).delete();
      if (rows.length > 0) await db.location_access.bulkPut(rows);
    },
  );

  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "location_access",
      entityId: userId,
      op: existing ? "update" : "insert",
      payload: {
        user_id: userId,
        all_locations: access.allLocations,
        location_ids: access.allLocations ? [] : uniqueIds,
      },
    }),
  );

  void noteLocalWrite(storeId);
}

/**
 * Locations the user may switch to. Admins and managers always see everything;
 * cashiers/viewers are filtered by their cached rule.
 */
export async function readAccessibleLocations(
  storeId: string,
  userId: string,
  role: Role,
): Promise<LocalLocation[]> {
  const rows = await db.locations.where({ store_id: storeId }).toArray();
  const active = rows
    .filter((row) => row.is_active !== false)
    .sort((a, b) => a.name.localeCompare(b.name));

  if (hasFullLocationAccess(role)) return active;

  const access = await readUserLocationAccess(storeId, userId);
  if (access.allLocations) return active;

  const allowed = new Set(access.locationIds);
  return active.filter((row) => allowed.has(row.id));
}

/** Stable id helper kept for callers that need a fresh local access row id. */
export function newLocationAccessId(): string {
  return newId();
}

import { db, newId } from "../db";
import { supabase } from "../supabase";
import { getDeviceId } from "../device";
import { enqueueOp, makeOp } from "../sync/queue";
import type {
  CompanySettings,
  InventoryLocation,
  MmConfig,
  OtherSettings,
  PrinterSettings,
  ZraConfig,
} from "../types";

const EMPTY = {
  enabled: false,
  ready: false,
  tpin: "",
  branchId: "",
  environment: "production",
};

function fromRow(row: Record<string, unknown> | null | undefined): ZraPublic | typeof EMPTY {
  if (!row) return EMPTY;
  return {
    enabled: row.zra_enabled === true,
    ready: row.zra_ready === true,
    tpin: (row.tpin as string) ?? "",
    branchId: (row.branch_id as string) ?? "",
    environment: (row.environment as string) ?? "production",
  };
}

export interface ZraPublic {
  enabled: boolean;
  ready: boolean;
  tpin: string;
  branchId: string;
  environment: string;
}

export async function readZraPublic(storeId: string): Promise<ZraPublic> {
  const row = await db.settings.get([storeId, "zra_public_config"]);
  return row ? fromRow(row.value as Record<string, unknown>) : EMPTY;
}

export async function refreshZraPublic(storeId: string): Promise<ZraPublic> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return readZraPublic(storeId);
  }

  const { data, error } = await supabase
    .from("zra_public_config")
    .select("tpin, branch_id, environment, zra_enabled, zra_ready")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return readZraPublic(storeId);

  const parsed = fromRow(data as Record<string, unknown>);
  await db.settings.put({
    key: "zra_public_config",
    store_id: storeId,
    value: parsed,
    updated_at: new Date().toISOString(),
  });

  return parsed;
}

export async function readSetting<T>(storeId: string, key: string): Promise<T | null> {
  const row = await db.settings.get([storeId, key]);
  return row ? (row.value as T) : null;
}

export async function cacheSetting(storeId: string, key: string, value: unknown): Promise<void> {
  await db.settings.put({
    key,
    store_id: storeId,
    value,
    updated_at: new Date().toISOString(),
  });
}

// ---------------------------------------------------------------------------
// Offline-first configuration (Settings screen) + inventory locations
// ---------------------------------------------------------------------------
//
// Settings used to talk to Supabase directly, so offline every save failed
// with "TypeError: Failed to fetch" and nothing was queued. These helpers
// always write the local Dexie cache first, enqueue an outbox op, and let the
// sync engine upload it when the connection returns.

export type ConfigTable =
  | "zra_config"
  | "mobile_money_config"
  | "company_settings"
  | "printer_settings"
  | "other_settings";

export const CONFIG_TABLES: ConfigTable[] = [
  "zra_config",
  "mobile_money_config",
  "company_settings",
  "printer_settings",
  "other_settings",
];

export interface SettingsSnapshot {
  zra: ZraConfig | null;
  mm: MmConfig | null;
  company: CompanySettings | null;
  printer: PrinterSettings | null;
  other: OtherSettings | null;
  locations: InventoryLocation[];
}

export function settingsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function readCachedConfig<T>(storeId: string, table: ConfigTable): Promise<T | null> {
  const row = await db.settings.get([storeId, table]);
  return row ? (row.value as T) : null;
}

export async function cacheConfig<T>(storeId: string, table: ConfigTable, value: T): Promise<void> {
  await db.settings.put({
    key: table,
    store_id: storeId,
    value,
    updated_at: new Date().toISOString(),
  });
}

export async function readCachedLocations(storeId: string): Promise<InventoryLocation[]> {
  const rows = await db.locations.where({ store_id: storeId }).toArray();
  return rows
    .filter((row) => row.is_active !== false)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((row) => ({ ...row }));
}

export async function readCachedSettings(storeId: string): Promise<SettingsSnapshot> {
  const [zra, mm, company, printer, other, locations] = await Promise.all([
    readCachedConfig<ZraConfig>(storeId, "zra_config"),
    readCachedConfig<MmConfig>(storeId, "mobile_money_config"),
    readCachedConfig<CompanySettings>(storeId, "company_settings"),
    readCachedConfig<PrinterSettings>(storeId, "printer_settings"),
    readCachedConfig<OtherSettings>(storeId, "other_settings"),
    readCachedLocations(storeId),
  ]);
  return { zra, mm, company, printer, other, locations };
}

/**
 * Refresh the settings snapshot from Supabase. Returns `null` when offline or
 * when the server cannot be reached, so callers simply keep the cached view.
 */
export async function refreshSettings(storeId: string): Promise<SettingsSnapshot | null> {
  if (settingsOffline()) return null;

  try {
    const [zraRes, mmRes, coRes, prRes, otRes, locRes] = await Promise.all([
      supabase.from("zra_config").select("*").eq("store_id", storeId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("mobile_money_config").select("*").eq("store_id", storeId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("company_settings").select("*").eq("store_id", storeId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("printer_settings").select("*").eq("store_id", storeId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("other_settings").select("*").eq("store_id", storeId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("inventory_locations").select("*").eq("store_id", storeId).order("name", { ascending: true }),
    ]);

    const snapshot = await readCachedSettings(storeId);

    // Do not clobber rows that still have an unsynced local edit: the server
    // copy is older until the outbox uploads.
    const pending = await db.outbox
      .where({ store_id: storeId })
      .filter((o) => o.status !== "done")
      .toArray();
    const lockedTables = new Set<string>();
    const lockedLocations = new Set<string>();
    for (const op of pending) {
      if (op.entity === "setting") {
        const table = (op.payload as { table?: string } | null)?.table;
        if (table) lockedTables.add(table);
      } else if (op.entity === "location") {
        lockedLocations.add(op.entity_id);
      }
    }

    if (!zraRes.error && zraRes.data && !lockedTables.has("zra_config")) {
      snapshot.zra = zraRes.data as ZraConfig;
      await cacheConfig(storeId, "zra_config", snapshot.zra);
    }
    if (!mmRes.error && mmRes.data && !lockedTables.has("mobile_money_config")) {
      snapshot.mm = mmRes.data as MmConfig;
      await cacheConfig(storeId, "mobile_money_config", snapshot.mm);
    }
    if (!coRes.error && coRes.data && !lockedTables.has("company_settings")) {
      snapshot.company = coRes.data as CompanySettings;
      await cacheConfig(storeId, "company_settings", snapshot.company);
    }
    if (!prRes.error && prRes.data && !lockedTables.has("printer_settings")) {
      snapshot.printer = prRes.data as PrinterSettings;
      await cacheConfig(storeId, "printer_settings", snapshot.printer);
    }
    if (!otRes.error && otRes.data && !lockedTables.has("other_settings")) {
      snapshot.other = otRes.data as OtherSettings;
      await cacheConfig(storeId, "other_settings", snapshot.other);
    }
    if (!locRes.error && Array.isArray(locRes.data)) {
      for (const row of locRes.data as InventoryLocation[]) {
        if (lockedLocations.has(row.id)) continue;
        await db.locations.put({ ...row, store_id: storeId });
      }
      snapshot.locations = await readCachedLocations(storeId);
    }

    return snapshot;
  } catch {
    return null;
  }
}

/**
 * Persist a settings row locally and queue it for upload. Works identically
 * online and offline; the sync engine sends the row as soon as it can.
 */
export async function saveConfigRow(
  storeId: string,
  table: ConfigTable,
  value: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const row: Record<string, unknown> = {
    ...value,
    id: typeof value.id === "string" && value.id ? value.id : newId(),
    store_id: storeId,
    created_at:
      typeof value.created_at === "string" && value.created_at ? value.created_at : now,
    updated_at: now,
  };

  await cacheConfig(storeId, table, row);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "setting",
      entityId: String(row.id),
      op: "insert",
      payload: { table, data: row },
    }),
  );

  // Push immediately when online; the timer/online handler also picks it up.
  void import("../sync/engine")
    .then((engine) => engine.noteLocalWrite(storeId))
    .catch(() => undefined);

  return row;
}

/** Create or update an inventory location locally, then queue it for upload. */
export async function saveLocation(
  storeId: string,
  input: { id?: string; name: string; code: string; address?: string | null; is_active?: boolean },
): Promise<InventoryLocation> {
  const now = new Date().toISOString();
  const existing = input.id ? await db.locations.get(input.id) : undefined;
  const row = {
    id: input.id ?? newId(),
    store_id: storeId,
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    address: input.address?.trim() || null,
    is_active: input.is_active ?? true,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };

  await db.locations.put(row);
  await enqueueOp(
    makeOp({
      storeId,
      deviceId: getDeviceId(),
      entity: "location",
      entityId: row.id,
      op: existing ? "update" : "insert",
      payload: row as unknown as Record<string, unknown>,
    }),
  );

  void import("../sync/engine")
    .then((engine) => engine.noteLocalWrite(storeId))
    .catch(() => undefined);

  return row;
}
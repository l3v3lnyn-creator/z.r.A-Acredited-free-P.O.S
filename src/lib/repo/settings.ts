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
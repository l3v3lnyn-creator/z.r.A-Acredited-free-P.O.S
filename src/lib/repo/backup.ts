import { db } from "../db";

/**
 * Whole-database backup and restore.
 *
 * A shop PC is the only copy of its data until the next sync, so a cashier or
 * manager needs a way to take a file off the machine and put it back after a
 * disk failure, reinstall or a corrupted profile. The file is a plain JSON
 * document with one array per Dexie table, which keeps it inspectable and
 * version-tolerant.
 */

const FORMAT = "lusaka-pos-backup";
const VERSION = 1;
const LAST_BACKUP_KEY = "last_backup_at";

/** Device-specific meta keys are never restored: another till's receipt
 * counter would collide with this one. The counter re-seeds from invoices. */
const DEVICE_META = /^(device_code|receipt_counter):/;

export interface BackupFile {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  tables: Record<string, unknown[]>;
}

export interface BackupSummary {
  exportedAt: string;
  invoices: number;
  products: number;
  customers: number;
  payments: number;
  shifts: number;
  pending: number;
}

export async function buildBackup(): Promise<BackupFile> {
  const tables: Record<string, unknown[]> = {};
  for (const table of db.tables) {
    tables[table.name] = await table.toArray();
  }
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    tables,
  };
}

/** Remember when a backup was last written so the app can nag before data is at risk. */
export async function recordBackup(at = new Date().toISOString()): Promise<void> {
  try {
    await db.meta.put({ key: LAST_BACKUP_KEY, value: at });
  } catch {
    /* non-fatal: a failed timestamp must not fail the backup itself */
  }
}

export async function lastBackupAt(): Promise<string | null> {
  try {
    const row = await db.meta.get(LAST_BACKUP_KEY);
    return typeof row?.value === "string" ? row.value : null;
  } catch {
    return null;
  }
}

/** Whole days since the last backup, or null if this device has never backed up. */
export async function daysSinceBackup(): Promise<number | null> {
  const at = await lastBackupAt();
  if (!at) return null;
  const time = new Date(at).getTime();
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.floor((Date.now() - time) / 86_400_000));
}

export function summarizeBackup(backup: BackupFile): BackupSummary {
  const count = (name: string) => (Array.isArray(backup.tables[name]) ? backup.tables[name].length : 0);
  const pending = (backup.tables.outbox ?? []).filter((op) => {
    const status = (op as { status?: string }).status;
    return status && status !== "done" && status !== "conflict";
  }).length;
  return {
    exportedAt: backup.exportedAt,
    invoices: count("invoices"),
    products: count("products"),
    customers: count("customers"),
    payments: count("sale_payments"),
    shifts: count("shift_closures"),
    pending,
  };
}

export function parseBackup(text: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  const backup = parsed as Partial<BackupFile>;
  if (!backup || backup.format !== FORMAT || typeof backup.tables !== "object" || backup.tables === null) {
    throw new Error("That is not a Lusaka POS backup file.");
  }
  if (typeof backup.version !== "number" || backup.version > VERSION) {
    throw new Error("This backup was made by a newer version of Lusaka POS.");
  }
  return backup as BackupFile;
}

/**
 * Replace every table with the backup's rows. Device meta keys are skipped so
 * this till keeps its own receipt prefix. Runs in one transaction: a bad row
 * rolls the whole restore back instead of leaving a half-empty database.
 */
export async function restoreBackup(backup: BackupFile): Promise<void> {
  if (backup.format !== FORMAT) throw new Error("Not a Lusaka POS backup file");
  const known = new Set(db.tables.map((table) => table.name));

  await db.transaction("rw", db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      if (!known.has(table.name)) continue;
      const rows = backup.tables[table.name];
      if (!Array.isArray(rows) || rows.length === 0) continue;

      if (table.name === "meta") {
        const safe = rows.filter((row) => !DEVICE_META.test(String((row as { key?: string }).key ?? "")));
        if (safe.length) await table.bulkPut(safe as never[]);
        continue;
      }

      await table.bulkPut(rows as never[]);
    }
  });
}

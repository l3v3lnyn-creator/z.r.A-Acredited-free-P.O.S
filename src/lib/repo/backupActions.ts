import { buildBackup, recordBackup } from "./backup";

export interface BackupSaveResult {
  ok: boolean;
  path?: string;
  canceled?: boolean;
  message?: string;
}

/**
 * Build and save a backup in one step, used by the backup reminder. Writes
 * through the desktop bridge when it exists and falls back to a browser
 * download in the web build. Always records the success timestamp.
 */
export async function saveBackupFile(): Promise<BackupSaveResult> {
  const backup = await buildBackup();
  const text = JSON.stringify(backup);

  if (window.pos?.saveBackup) {
    const result = await window.pos.saveBackup(text);
    if (result.ok) await recordBackup();
    return result;
  }

  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `lusaka-pos-backup-${backup.exportedAt.replace(/[:.]/g, "-")}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  await recordBackup();
  return { ok: true };
}

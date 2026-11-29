import { getActiveStoreId } from "./activeStore";
import { db } from "./db";
import { getSyncSnapshot } from "./sync/engine";

/**
 * Collects everything support needs to debug a shop's install without asking
 * the cashier to describe it: versions, local table sizes, the outbox state and
 * the most recent sync failures. Payloads are deliberately excluded so no
 * prices, customer details or credentials leave the device.
 */
export async function buildDiagnosticsReport(): Promise<Record<string, unknown>> {
  const storeId = getActiveStoreId();
  const sync = getSyncSnapshot();

  const [invoices, products, customers, menuItems, settingsRows, outboxTotal] = await Promise.all([
    db.invoices.count(),
    db.products.count(),
    db.customers.count(),
    db.menu_items.count(),
    db.settings.count(),
    db.outbox.count(),
  ]);

  const outboxByStatus: Record<string, number> = {};
  let recentProblems: Array<Record<string, unknown>> = [];

  if (storeId) {
    const ops = await db.outbox.where({ store_id: storeId }).toArray();
    for (const op of ops) {
      outboxByStatus[op.status] = (outboxByStatus[op.status] ?? 0) + 1;
    }
    recentProblems = ops
      .filter((op) => op.status === "failed" || op.status === "conflict")
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 10)
      .map((op) => ({
        op_id: op.op_id,
        entity: op.entity,
        entity_id: op.entity_id,
        operation: op.op,
        status: op.status,
        attempts: op.attempts,
        last_error: op.last_error,
        queued_at: new Date(op.created_at).toISOString(),
      }));
  }

  let version = "web";
  try {
    if (window.pos?.getVersion) version = await window.pos.getVersion();
  } catch {
    // Version lookup is best-effort; the report is still useful without it.
  }

  return {
    generated_at: new Date().toISOString(),
    app: {
      version,
      desktop: Boolean(window.pos?.isDesktop),
      platform: window.pos?.platform ?? navigator.platform,
      user_agent: navigator.userAgent,
      language: navigator.language,
      online: navigator.onLine,
      screen: `${window.screen.width}x${window.screen.height} @${window.devicePixelRatio}x`,
      storage: await storageEstimate(),
    },
    store: {
      active_store_id: storeId,
      local_rows: {
        invoices,
        products,
        customers,
        menu_items: menuItems,
        settings: settingsRows,
      },
    },
    sync: {
      ...sync,
      outbox_total: outboxTotal,
      outbox_by_status: outboxByStatus,
    },
    recent_problems: recentProblems,
    local_storage_keys: localStorageKeys(),
  };
}

async function storageEstimate(): Promise<{ usage_mb: number; quota_mb: number } | null> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate) return null;
    return {
      usage_mb: Math.round(((estimate.usage ?? 0) / 1024 / 1024) * 10) / 10,
      quota_mb: Math.round(((estimate.quota ?? 0) / 1024 / 1024) * 10) / 10,
    };
  } catch {
    return null;
  }
}

/** Key names only — values can contain tokens, so they are never exported. */
function localStorageKeys(): string[] {
  try {
    return Object.keys(localStorage).sort();
  } catch {
    return [];
  }
}

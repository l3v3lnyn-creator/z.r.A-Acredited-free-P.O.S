import { db } from "../db";
import { supabase } from "../supabase";
import { fiscaliseInvoice, mapFiscalResponse } from "../zra";

const MAX_ATTEMPTS = 8;

/**
 * Sales taken while offline are stored with sale_status='pending'. Once the
 * invoice exists on the server this worker submits it to ZRA, exactly like the
 * online checkout path does. Failures are retried on later sync cycles.
 */
export async function fiscalisePendingInvoices(storeId: string, limit = 5): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;

  const { data: cfg } = await supabase
    .from("zra_public_config")
    .select("zra_enabled")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!(cfg as { zra_enabled?: boolean } | null)?.zra_enabled) return 0;

  const pending = await db.invoices
    .where({ store_id: storeId, sync_state: "synced" })
    .filter((inv) => inv.sale_status === "pending" && (inv.zra_attempts ?? 0) < MAX_ATTEMPTS)
    .limit(limit)
    .toArray();

  let done = 0;

  for (const inv of pending) {
    const attempts = (inv.zra_attempts ?? 0) + 1;
    try {
      const result = await fiscaliseInvoice({
        localid: inv.localid,
        user: inv.user_name ?? "system",
        lines: inv.lines ?? [],
        payment_type_code: "01",
      });

      if (result.ok) {
        const mapped = mapFiscalResponse(result.data);
        const saleStatus = (mapped.sale_status as string | undefined) ?? "fiscalised";
        await supabase
          .from("zra_invoices")
          .update({ ...mapped, sale_status: saleStatus })
          .eq("id", inv.id);

        await db.invoices.update(inv.id, {
          ...mapped,
          sale_status: saleStatus,
          zra_attempts: attempts,
          zra_last_error: null,
        } as never);
        done += 1;
      } else {
        await db.invoices.update(inv.id, {
          zra_attempts: attempts,
          zra_last_error: result.error ?? "Fiscalisation failed",
        } as never);
      }
    } catch (err) {
      await db.invoices.update(inv.id, {
        zra_attempts: attempts,
        zra_last_error: err instanceof Error ? err.message : "Fiscalisation failed",
      } as never);
    }
  }

  return done;
}

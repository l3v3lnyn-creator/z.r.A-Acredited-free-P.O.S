import { useEffect, useState } from "react";
import { db } from "../lib/db";
import type { ZraProduct } from "../lib/types";

/**
 * The products this store sells most, for the register's quick-key strip.
 *
 * Ranks by units sold over the last 30 days from the local invoice cache, then
 * fills any remaining slots with catalogue order. Reads Dexie only, so it works
 * on a till with no network.
 */
export function useQuickKeys(
  storeId: string | null,
  products: ZraProduct[],
  limit = 6,
): ZraProduct[] {
  const [quick, setQuick] = useState<ZraProduct[]>([]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (!storeId || products.length === 0) {
        if (!cancelled) setQuick([]);
        return;
      }

      const since = Date.now() - 30 * 86400000;
      const invoices = await db.invoices.where({ store_id: storeId }).toArray();
      const units = new Map<string, number>();

      for (const invoice of invoices) {
        const createdAt = invoice.created_at ? new Date(invoice.created_at).getTime() : 0;
        if (createdAt < since) continue;
        for (const line of invoice.lines ?? []) {
          units.set(line.plu, (units.get(line.plu) ?? 0) + line.qty);
        }
      }

      const byPlu = new Map(products.map((product) => [product.plu, product]));
      const ranked: ZraProduct[] = [];
      const seen = new Set<string>();

      for (const [plu] of [...units.entries()].sort((a, b) => b[1] - a[1])) {
        const product = byPlu.get(plu);
        if (!product || product.archive || seen.has(product.id)) continue;
        ranked.push(product);
        seen.add(product.id);
        if (ranked.length >= limit) break;
      }

      for (const product of products) {
        if (ranked.length >= limit) break;
        if (product.archive || seen.has(product.id)) continue;
        ranked.push(product);
        seen.add(product.id);
      }

      if (!cancelled) setQuick(ranked);
    };

    run().catch(() => {
      if (!cancelled) setQuick(products.slice(0, limit));
    });

    return () => {
      cancelled = true;
    };
  }, [storeId, products, limit]);

  return quick;
}

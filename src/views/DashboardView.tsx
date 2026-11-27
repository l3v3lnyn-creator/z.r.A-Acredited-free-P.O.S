import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { ZraInvoice, ZraProduct } from "../lib/types";
import { formatMoney, formatShortDate } from "../lib/money";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { localInvoices, localProducts, isOfflineError } from "../lib/repo/reports";
import { getActiveStoreId } from "../lib/activeStore";

function computeStats(sales: ZraInvoice[]) { /* placeholder */ return { total: 0 }; }
function computeInventoryStats(products: ZraProduct[]) { /* placeholder */ return { low: 0 }; }

export function DashboardView({ toasts }: { toasts?: any }) {
  const { locationId } = useActiveLocation();
  const [sales, setSales] = useState<ZraInvoice[]>([]);
  const [products, setProducts] = useState<ZraProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const storeId = getActiveStoreId();
      if (!storeId) { setLoading(false); return; }
      const since = new Date(); since.setDate(since.getDate() - 30);
      
      // Cache-first: always load local data first
      setSales(await localInvoices(storeId, { since, locationId }));
      setProducts(await localProducts(storeId));
      setLoading(false);

      // Background refresh from Supabase if online
      if (typeof navigator !== "undefined" && navigator.onLine !== false) {
        try {
          let salesQ = supabase.from("zra_invoices").select("*").gte("created_at", since.toISOString()).order("created_at", { ascending: false });
          if (locationId && locationId !== "all") salesQ = salesQ.eq("location_id", locationId);
          const [salesRes, prodRes] = await Promise.all([
            salesQ,
            supabase.from("zra_products").select("*").eq("archive", false),
          ]);
          if (!salesRes.error && !prodRes.error) {
            setSales((salesRes.data as ZraInvoice[]) ?? []);
            setProducts((prodRes.data as ZraProduct[]) ?? []);
          }
        } catch (err) { /* ignore background refresh failure */ }
      }
    })();
  }, [locationId]);

  const stats = useMemo(() => computeStats(sales), [sales]);
  const invStats = useMemo(() => computeInventoryStats(products), [products]);

  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;
  if (error) return <EmptyState title="Could not load dashboard" description={error} />;

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Overview · Last 30 days</p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-[-0.035em] text-ink-900 sm:text-[28px]">Dashboard</h2>
          <p className="mt-1 text-xs font-medium text-ink-500 sm:text-sm">Sales performance and inventory at a glance</p>
        </div>
        <span className="hidden items-center gap-1.5 rounded-full border border-brand-100 bg-white/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-700 shadow-card sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-brand-500" />
          Live data
        </span>
      </div>
    </div>
  );
}
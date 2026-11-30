import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { ZraInvoice, ZraProduct } from "../lib/types";
import { formatMoney, formatShortDate } from "../lib/money";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { localInvoices, localProducts } from "../lib/repo/reports";
import { getActiveStoreId } from "../lib/activeStore";

interface DashboardStats {
  totalRevenue: number;
  totalTax: number;
  transactionCount: number;
  avgSale: number;
  refundCount: number;
  refundTotal: number;
  itemsSold: number;
  payLaterCount: number;
}

interface DailyPoint {
  date: string;
  revenue: number;
  count: number;
}

interface TopProduct {
  name: string;
  qty: number;
  revenue: number;
}

interface InventoryStats {
  totalProducts: number;
  lowStock: number;
  outOfStock: number;
  lowStockItems: ZraProduct[];
}

function computeStats(sales: ZraInvoice[]): DashboardStats {
  let totalRevenue = 0;
  let totalTax = 0;
  let itemsSold = 0;
  let refundCount = 0;
  let refundTotal = 0;
  let payLaterCount = 0;

  for (const s of sales) {
    const amount = s.tot_amt ?? 0;
    const tax = s.tot_tax_amt ?? 0;
    const itemCount = s.tot_item_cnt ?? s.lines?.length ?? 0;

    if (s.refund) {
      refundCount++;
      refundTotal += amount;
    } else {
      totalRevenue += amount;
      totalTax += tax;
      itemsSold += itemCount;
    }

    if (s.payment_status === "unpaid" || s.balance_due > 0) {
      payLaterCount++;
    }
  }

  const validSales = sales.filter(s => !s.refund);
  const transactionCount = validSales.length;
  const avgSale = transactionCount > 0 ? totalRevenue / transactionCount : 0;

  return { totalRevenue, totalTax, transactionCount, avgSale, refundCount, refundTotal, itemsSold, payLaterCount };
}

function computeDailySeries(sales: ZraInvoice[], days: number): DailyPoint[] {
  const now = new Date();
  const buckets: DailyPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    buckets.push({ date: d.toISOString(), revenue: 0, count: 0 });
  }

  const dayMs = 86400000;
  const startMs = new Date(buckets[0].date).getTime();

  for (const s of sales) {
    if (s.refund) continue;
    const created = new Date(s.created_at).getTime();
    const idx = Math.floor((created - startMs) / dayMs);
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].revenue += s.tot_amt ?? 0;
      buckets[idx].count += 1;
    }
  }

  return buckets;
}

function computeTopProducts(sales: ZraInvoice[], limit: number): TopProduct[] {
  const map = new Map<string, TopProduct>();
  for (const s of sales) {
    if (s.refund || !s.lines) continue;
    for (const line of s.lines) {
      const key = line.plu || line.description || "Unknown";
      const existing = map.get(key);
      const lineTotal = line.lineTotal ?? 0;
      if (existing) {
        existing.qty += line.qty;
        existing.revenue += lineTotal;
      } else {
        map.set(key, { name: line.description || key, qty: line.qty, revenue: lineTotal });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue).slice(0, limit);
}

function computeInventoryStats(products: ZraProduct[]): InventoryStats {
  const active = products.filter(p => !p.archive);
  const lowStockItems = active
    .filter(p => p.stock_quantity <= p.reorder_point && p.reorder_point > 0)
    .sort((a, b) => a.stock_quantity - b.stock_quantity)
    .slice(0, 6);
  return {
    totalProducts: active.length,
    lowStock: active.filter(p => p.stock_quantity <= p.reorder_point && p.reorder_point > 0).length,
    outOfStock: active.filter(p => p.stock_quantity <= 0).length,
    lowStockItems,
  };
}

function Sparkline({ data, width = 280, height = 64 }: { data: DailyPoint[]; width?: number; height?: number }) {
  if (data.length === 0) return null;
  const maxVal = Math.max(...data.map(d => d.revenue), 1);
  const minVal = Math.min(...data.map(d => d.revenue), 0);
  const range = maxVal - minVal || 1;
  const stepX = width / (data.length - 1 || 1);

  const points = data.map((d, i) => {
    const x = i * stepX;
    const y = height - ((d.revenue - minVal) / range) * (height - 8) - 4;
    return { x, y, ...d };
  });

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L ${width.toFixed(1)} ${height} L 0 ${height} Z`;
  const lastPoint = points[points.length - 1];
  const prevRevenue = data.length > 1 ? data[data.length - 2].revenue : 0;
  const trend = lastPoint.revenue - prevRevenue;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" preserveAspectRatio="none" style={{ height }}>
        <defs>
          <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--env-primary, #2c8a62)" stopOpacity="0.25" />
            <stop offset="100%" stopColor="var(--env-primary, #2c8a62)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#spark-fill)" />
        <path d={linePath} fill="none" stroke="var(--env-primary, #2c8a62)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={lastPoint.x} cy={lastPoint.y} r="3" fill="var(--env-primary, #2c8a62)" />
        <circle cx={lastPoint.x} cy={lastPoint.y} r="6" fill="var(--env-primary, #2c8a62)" opacity="0.2" />
      </svg>
      {trend !== 0 && (
        <span className={`absolute right-0 top-0 flex items-center gap-0.5 text-[10px] font-bold ${trend > 0 ? "text-success-600" : "text-error-500"}`}>
          {trend > 0 ? "↑" : "↓"} {formatMoney(Math.abs(trend))}
        </span>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  icon,
  accent,
  sub,
  delay,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  accent: string;
  sub?: string;
  delay: number;
}) {
  return (
    <div
      className="card-hover animate-env-pop p-4 sm:p-5"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-500">{label}</p>
          <p className="mt-2 font-display text-xl font-bold tracking-[-0.03em] text-ink-900 sm:text-2xl">{value}</p>
          {sub && <p className="mt-1 text-[11px] font-medium text-ink-400">{sub}</p>}
        </div>
        <div className={`stat-badge flex-shrink-0 ${accent}`}>
          {icon}
        </div>
      </div>
    </div>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function DashboardView({ toasts }: { toasts?: any }) {
  const { locationId } = useActiveLocation();
  const [sales, setSales] = useState<ZraInvoice[]>([]);
  const [products, setProducts] = useState<ZraProduct[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const storeId = getActiveStoreId();
      if (!storeId) { setLoading(false); return; }
      const since = new Date(); since.setDate(since.getDate() - 30);

      setSales(await localInvoices(storeId, { since, locationId }));
      setProducts(await localProducts(storeId));
      setLoading(false);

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
        } catch { /* ignore background refresh failure */ }
      }
    })();
  }, [locationId]);

  const stats = useMemo(() => computeStats(sales), [sales]);
  const daily = useMemo(() => computeDailySeries(sales, 7), [sales]);
  const topProducts = useMemo(() => computeTopProducts(sales, 5), [sales]);
  const invStats = useMemo(() => computeInventoryStats(products), [products]);

  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;

  const todayRevenue = daily[daily.length - 1]?.revenue ?? 0;
  const todayCount = daily[daily.length - 1]?.count ?? 0;
  const hasData = stats.transactionCount > 0;

  return (
    <div className="p-4 sm:p-6">
      {/* Header */}
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Overview · Last 30 days</p>
          <h2 className="mt-1 font-display text-2xl font-bold tracking-[-0.035em] text-ink-900 sm:text-[28px]">Dashboard</h2>
          <p className="mt-1 text-xs font-medium text-ink-500 sm:text-sm">Sales performance and inventory at a glance</p>
        </div>
        <span className="hidden items-center gap-1.5 rounded-full border border-brand-100 bg-white/70 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-700 shadow-card sm:flex">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-500" />
          Live data
        </span>
      </div>

      {!hasData ? (
        <EmptyState
          title="No sales yet"
          description="Once you start making sales, your dashboard will show revenue trends, top products, and inventory alerts here."
        />
      ) : (
        <>
          {/* Stat cards */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              label="Total Revenue"
              value={formatMoney(stats.totalRevenue)}
              sub={`${stats.transactionCount} transactions`}
              accent="bg-brand-50 text-brand-700"
              delay={0}
              icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>}
            />
            <StatCard
              label="Avg Sale"
              value={formatMoney(stats.avgSale)}
              sub={`${stats.itemsSold} items sold`}
              accent="bg-accent-50 text-accent-700"
              delay={60}
              icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13 5.4 5M7 13l-2 6h12" /><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /></svg>}
            />
            <StatCard
              label="Tax Collected"
              value={formatMoney(stats.totalTax)}
              sub="ZRA remittable"
              accent="bg-secondary-50 text-secondary-700"
              delay={120}
              icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M9 13h6M9 17h6" /></svg>}
            />
            <StatCard
              label="Today"
              value={formatMoney(todayRevenue)}
              sub={`${todayCount} sales today`}
              accent="bg-success-50 text-success-700"
              delay={180}
              icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>}
            />
          </div>

          {/* Chart + top products */}
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {/* Revenue chart */}
            <div className="card-flat animate-env-pop p-5 lg:col-span-2" style={{ animationDelay: "240ms" }}>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="section-label">Revenue · Last 7 days</p>
                  <p className="mt-1 font-display text-lg font-bold tracking-[-0.02em] text-ink-900">
                    {formatMoney(daily.reduce((s, d) => s + d.revenue, 0))}
                  </p>
                </div>
              </div>
              <Sparkline data={daily} />
              <div className="mt-3 flex justify-between">
                {daily.map((d, i) => (
                  <div key={i} className="text-center">
                    <p className="text-[9px] font-semibold uppercase tracking-wide text-ink-400">
                      {DAYS[new Date(d.date).getDay()]}
                    </p>
                    <p className="mt-0.5 text-[10px] font-bold text-ink-600">
                      {d.revenue > 999 ? `${(d.revenue / 1000).toFixed(1)}k` : d.revenue.toFixed(0)}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Top products */}
            <div className="card-flat animate-env-pop p-5" style={{ animationDelay: "300ms" }}>
              <p className="section-label mb-4">Top Products</p>
              {topProducts.length === 0 ? (
                <p className="text-sm text-ink-400">No product data yet.</p>
              ) : (
                <div className="space-y-3">
                  {topProducts.map((p, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-ink-100 text-[11px] font-bold text-ink-600">
                        {i + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-ink-800">{p.name}</p>
                        <p className="text-[10px] text-ink-400">{p.qty} sold</p>
                      </div>
                      <p className="flex-shrink-0 text-xs font-bold text-brand-700">{formatMoney(p.revenue)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Inventory + alerts row */}
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {/* Inventory summary */}
            <div className="card-flat animate-env-pop p-5" style={{ animationDelay: "360ms" }}>
              <p className="section-label mb-4">Inventory</p>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-500">Total Products</span>
                  <span className="font-display text-sm font-bold text-ink-900">{invStats.totalProducts}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-500">Low Stock</span>
                  <span className={`font-display text-sm font-bold ${invStats.lowStock > 0 ? "text-warning-600" : "text-ink-900"}`}>{invStats.lowStock}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-500">Out of Stock</span>
                  <span className={`font-display text-sm font-bold ${invStats.outOfStock > 0 ? "text-error-600" : "text-ink-900"}`}>{invStats.outOfStock}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-ink-500">Pay Later Sales</span>
                  <span className={`font-display text-sm font-bold ${stats.payLaterCount > 0 ? "text-accent-600" : "text-ink-900"}`}>{stats.payLaterCount}</span>
                </div>
                {stats.refundCount > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-ink-500">Refunds</span>
                    <span className="font-display text-sm font-bold text-error-600">{stats.refundCount} ({formatMoney(stats.refundTotal)})</span>
                  </div>
                )}
              </div>
            </div>

            {/* Low stock alerts */}
            <div className="card-flat animate-env-pop p-5 lg:col-span-2" style={{ animationDelay: "420ms" }}>
              <div className="mb-4 flex items-center justify-between">
                <p className="section-label">Low Stock Alerts</p>
                {invStats.lowStock > 0 && (
                  <span className="chip-warning">{invStats.lowStock} items</span>
                )}
              </div>
              {invStats.lowStockItems.length === 0 ? (
                <div className="flex items-center gap-2 text-sm text-ink-400">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>
                  All products are well stocked.
                </div>
              ) : (
                <div className="space-y-2">
                  {invStats.lowStockItems.map((p) => (
                    <div key={p.id} className="flex items-center gap-3 rounded-xl border border-ink-200/60 bg-ink-50/50 px-3 py-2.5">
                      <div className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg ${p.stock_quantity <= 0 ? "bg-error-50 text-error-600" : "bg-warning-50 text-warning-600"}`}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 8l-5-5H8L3 8v8l5 5h8l5-5V8z" /><path d="M12 3v18" /></svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-ink-800">{p.name}</p>
                        <p className="text-[10px] text-ink-400">Reorder at {p.reorder_point}</p>
                      </div>
                      <span className={`flex-shrink-0 text-xs font-bold ${p.stock_quantity <= 0 ? "text-error-600" : "text-warning-600"}`}>
                        {p.stock_quantity} left
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

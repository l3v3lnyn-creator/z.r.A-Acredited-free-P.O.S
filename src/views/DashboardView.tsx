import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { ZraInvoice, ZraProduct } from "../lib/types";
import { formatMoney, formatShortDate } from "../lib/money";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { useActiveLocation } from "../hooks/useActiveLocation";

export function DashboardView(_: { toasts?: unknown }) {
  const { locationId } = useActiveLocation();
  const [sales, setSales] = useState<ZraInvoice[]>([]);
  const [products, setProducts] = useState<ZraProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const since = new Date(); since.setDate(since.getDate() - 30);
      let salesQ = supabase.from("zra_invoices").select("*").gte("created_at", since.toISOString()).order("created_at", { ascending: false });
      if (locationId && locationId !== "all") salesQ = salesQ.eq("location_id", locationId);
      const [salesRes, prodRes] = await Promise.all([
        salesQ,
        supabase.from("zra_products").select("*").eq("archive", false),
      ]);
      if (salesRes.error) { setError(salesRes.error.message); setLoading(false); return; }
      setSales((salesRes.data as ZraInvoice[]) ?? []);
      setProducts((prodRes.data as ZraProduct[]) ?? []);
      setLoading(false);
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
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4 animate-stagger">
        <StatCard label="Today's sales" value={formatMoney(stats.todayTotal)} sub={`${stats.todayCount} transactions`} icon="revenue" tone="brand" />
        <StatCard label="Last 30 days" value={formatMoney(stats.monthTotal)} sub={`${stats.monthCount} transactions`} icon="calendar" tone="blue" />
        <StatCard label="VAT collected (30d)" value={formatMoney(stats.monthTax)} sub="Standard rated" icon="tax" tone="amber" />
        <StatCard label="Fiscalisation rate" value={stats.zraCount === 0 ? "—" : `${stats.fiscalRate}%`} sub={stats.zraCount === 0 ? (stats.nonFiscal > 0 ? `${stats.nonFiscal} local sales (ZRA off)` : "No ZRA sales in period") : `${stats.fiscalised} of ${stats.zraCount} ZRA sales`} icon="shield" tone="emerald" />
      </div>
      <div className="mt-4 grid gap-3 sm:gap-4 lg:grid-cols-3">
        <div className="card p-3 sm:p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink-900">Last 14 days</h3>
            <span className="chip bg-brand-50 text-brand-700">Revenue trend</span>
          </div>
          {stats.daily.length === 0 ? <EmptyState title="No sales in the last 14 days" /> : <BarsChart data={stats.daily} />}
        </div>
        <div className="card p-3 sm:p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">Top products (30d)</h3>
          {stats.topProducts.length === 0 ? <EmptyState title="No product sales yet" /> : (
            <ol className="space-y-2.5">
              {stats.topProducts.map((p, i) => (
                <li key={p.name} className="flex items-center gap-3">
                  <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg text-xs font-bold ${i === 0 ? "bg-amber-100 text-amber-700" : i === 1 ? "bg-ink-200 text-ink-600" : i === 2 ? "bg-orange-100 text-orange-700" : "bg-ink-100 text-ink-500"}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{p.name}</span>
                  <span className="flex-shrink-0 text-sm font-semibold text-ink-900">{formatMoney(p.total)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <StatCard label="Inventory value" value={formatMoney(invStats.totalValue)} sub={`${invStats.totalUnits.toLocaleString()} units in stock`} icon="box" tone="brand" />
        <StatCard label="Low stock items" value={String(invStats.lowCount)} sub="At or below reorder point" icon="alert" tone="amber" />
        <StatCard label="Out of stock" value={String(invStats.outCount)} sub="Zero units on hand" icon="x" tone="rose" />
        <StatCard label="Potential profit" value={formatMoney(invStats.potentialProfit)} sub="Retail minus cost" icon="trending" tone="emerald" />
      </div>
      {invStats.lowItems.length > 0 && (
        <div className="mt-3 card p-3 sm:p-4">
          <div className="mb-3 flex items-center gap-2">
            <h3 className="text-sm font-semibold text-ink-900">Low stock alerts</h3>
            <span className="chip bg-amber-100 text-amber-700 animate-pulse">{invStats.lowItems.length}</span>
          </div>
          <div className="space-y-2">
            {invStats.lowItems.map((p) => (
              <div key={p.id} className="flex items-center gap-3 rounded-lg bg-amber-50/50 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{p.name}</span>
                <span className="flex-shrink-0 text-xs text-ink-400">Reorder at {p.reorder_point}</span>
                <span className="flex-shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700">{Number(p.stock_quantity).toFixed(0)} left</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const TONE_STYLES: Record<string, { bg: string; text: string; bar: string }> = {
  brand: { bg: "bg-brand-50", text: "text-brand-600", bar: "from-brand-400 to-brand-600" },
  blue: { bg: "bg-blue-50", text: "text-blue-600", bar: "from-blue-400 to-blue-600" },
  amber: { bg: "bg-amber-50", text: "text-amber-600", bar: "from-amber-400 to-amber-600" },
  emerald: { bg: "bg-emerald-50", text: "text-emerald-600", bar: "from-emerald-400 to-emerald-600" },
  rose: { bg: "bg-rose-50", text: "text-rose-600", bar: "from-rose-400 to-rose-600" },
};

const ICONS: Record<string, React.ReactNode> = {
  revenue: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>,
  calendar: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>,
  tax: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 17l4-4 3 3 5-6" /></svg>,
  shield: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" /><path d="m9 12 2 2 4-4" /></svg>,
  box: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></svg>,
  alert: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><path d="M12 9v4M12 17h.01" /></svg>,
  x: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6M9 9l6 6" /></svg>,
  trending: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 6l-9.5 9.5-5-5L1 18" /><path d="M17 6h6v6" /></svg>,
};

function StatCard({ label, value, sub, icon, tone }: { label: string; value: string; sub: string; icon?: string; tone?: string }) {
  const t = TONE_STYLES[tone ?? "brand"] ?? TONE_STYLES.brand;
  return (
    <div className="card group relative overflow-hidden p-3.5 sm:p-4">
      <span className={`absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${t.bar} opacity-75`} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-ink-400">{label}</p>
          <p className="mt-1.5 font-display text-xl font-bold tracking-[-0.035em] text-ink-900 sm:text-2xl">{value}</p>
          <p className="mt-1 text-[11px] text-ink-400">{sub}</p>
        </div>
        {icon && ICONS[icon] && (
          <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ring-black/[0.035] ${t.bg} ${t.text} transition-transform group-hover:scale-110 [&>svg]:h-[18px] [&>svg]:w-[18px]`}>
            {ICONS[icon]}
          </div>
        )}
      </div>
    </div>
  );
}

function BarsChart({ data }: { data: { day: string; total: number }[] }) {
  const max = Math.max(...data.map((d) => d.total), 1);
  return (
    <div className="flex h-44 items-end gap-1 sm:gap-1.5">
      {data.map((d) => (
        <div key={d.day} className="group flex flex-1 flex-col items-center gap-1">
          <div className="flex w-full flex-1 items-end">
            <div className="relative w-full rounded-t bg-gradient-to-t from-brand-500 to-brand-400 transition-all duration-200 hover:from-brand-600 hover:to-brand-500" style={{ height: `${Math.max(2, (d.total / max) * 100)}%` }} title={`${formatShortDate(d.day)}: ${formatMoney(d.total)}`}>
              <div className="absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink-900 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">{formatMoney(d.total)}</div>
            </div>
          </div>
          <span className="hidden text-[10px] text-ink-400 sm:inline">{formatShortDate(d.day).slice(0, 6)}</span>
        </div>
      ))}
    </div>
  );
}

function computeStats(sales: ZraInvoice[]) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const today = sales.filter((s) => s.created_at >= todayStart);
  const todayTotal = today.reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const monthTotal = sales.reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const monthTax = sales.reduce((s, x) => s + (x.tot_tax_amt ?? 0), 0);
  const zraSales = sales.filter((s) => s.sale_status !== "not_required");
  const fiscalised = zraSales.filter((s) => s.sale_status === "fiscalised").length;
  const fiscalRate = zraSales.length ? Math.round((fiscalised / zraSales.length) * 100) : 0;
  const nonFiscal = sales.length - zraSales.length;
  const days: { day: string; total: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now); d.setDate(d.getDate() - i);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toISOString();
    const total = sales.filter((s) => s.created_at >= start && s.created_at < end).reduce((s, x) => s + (x.tot_amt ?? 0), 0);
    days.push({ day: start, total });
  }
  const productTotals = new Map<string, number>();
  for (const s of sales) for (const l of s.lines) { const name = l.description ?? l.plu; productTotals.set(name, (productTotals.get(name) ?? 0) + (l.lineTotal ?? 0)); }
  const topProducts = Array.from(productTotals.entries()).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total).slice(0, 6);
  return { todayTotal, todayCount: today.length, monthTotal, monthCount: sales.length, monthTax, fiscalised, fiscalRate, zraCount: zraSales.length, nonFiscal, daily: days, topProducts };
}

function computeInventoryStats(products: ZraProduct[]) {
  const totalUnits = products.reduce((s, p) => s + Number(p.stock_quantity ?? 0), 0);
  const totalValue = products.reduce((s, p) => s + (Number(p.cost_price) || 0) * Number(p.stock_quantity ?? 0), 0);
  const retailValue = products.reduce((s, p) => s + Number(p.selling_incl || 0) * Number(p.stock_quantity ?? 0), 0);
  const potentialProfit = retailValue - totalValue;
  const lowItems = products
    .filter((p) => Number(p.stock_quantity) <= (Number(p.reorder_point) || 0) && (Number(p.reorder_point) || 0) > 0)
    .sort((a, b) => Number(a.stock_quantity) - Number(b.stock_quantity))
    .slice(0, 6);
  const lowCount = products.filter((p) => Number(p.stock_quantity) <= (Number(p.reorder_point) || 0) && Number(p.stock_quantity) > 0 && (Number(p.reorder_point) || 0) > 0).length;
  const outCount = products.filter((p) => Number(p.stock_quantity) <= 0).length;
  return { totalUnits, totalValue, potentialProfit, lowCount, outCount, lowItems };
}

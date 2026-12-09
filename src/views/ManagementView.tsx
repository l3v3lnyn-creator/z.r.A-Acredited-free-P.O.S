import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { ZraInvoice, ZraProduct, CashTransaction, CashTxType } from "../lib/types";
import { formatMoney, formatDate, formatShortDate } from "../lib/money";
import { toCSV, downloadCSV, parseCSV } from "../lib/csv";
import { downloadXlsx } from "../lib/spreadsheet";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { PageSkeleton } from "../components/Skeleton";
import { localInvoices, localProducts, localCashTransactions } from "../lib/repo/reports";
import { queueCashTransaction } from "../lib/repo/cash";
import { shiftCashTotals, invoiceCash } from "../lib/shift";
import { closeShift } from "../lib/repo/shifts";
import { loadPrinterSettings, printZReport } from "../lib/printer";
import { useShiftClosures } from "../hooks/useShiftClosures";
import { getActiveStoreId } from "../lib/activeStore";
import type { Toasts } from "../hooks/useToasts";
import { ReceiptsReport } from "./ReceiptsReport";
import { AccountingView } from "./AccountingView";
import { PayrollView } from "./PayrollView";
import { LocationsPanel } from "./LocationsPanel";
import { AuditLogPanel } from "../components/AuditLogPanel";

type Sub = "overview" | "sales" | "products" | "inventory" | "expenses" | "cash" | "company" | "shift" | "tax" | "staff" | "receipts" | "accounting" | "payroll" | "locations" | "audit";

const SUB_TABS: { id: Sub; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "sales", label: "Sales Report" },
  { id: "products", label: "Product Report" },
  { id: "inventory", label: "Inventory Report" },
  { id: "expenses", label: "Expense Report" },
  { id: "cash", label: "Pay In / Out" },
  { id: "company", label: "Company Report" },
  { id: "shift", label: "Shift Report" },
  { id: "tax", label: "Tax Report" },
  { id: "staff", label: "Staff Report" },
  { id: "receipts", label: "Receipt History" },
  { id: "accounting", label: "Accounting" },
  { id: "payroll", label: "Payroll" },
  { id: "locations", label: "Warehouses" },
  { id: "audit", label: "Activity Log" },
];

export function ManagementView({ toasts }: { toasts: Toasts }) {
  const { locationId } = useActiveLocation();
  const [sub, setSub] = useState<Sub>("overview");
  const [range, setRange] = useState<"7" | "30" | "90" | "custom">("30");
  const todayStr = new Date().toISOString().slice(0, 10);
  const monthAgoStr = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const [fromDate, setFromDate] = useState(monthAgoStr);
  const [toDate, setToDate] = useState(todayStr);
  const [sales, setSales] = useState<ZraInvoice[]>([]);
  const [products, setProducts] = useState<ZraProduct[]>([]);
  const [cashTx, setCashTx] = useState<CashTransaction[]>([]);
  const [staff, setStaff] = useState<{ id: string; full_name: string; email: string; role: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const locFilter = locationId && locationId !== "all" ? locationId : null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const storeId = getActiveStoreId();
      if (!storeId) { if (!cancelled) setLoading(false); return; }
      setLoading(true);
      let since: Date;
      let until: Date | null = null;
      if (range === "custom") {
        if (!fromDate || !toDate) { setLoading(false); return; }
        since = new Date(fromDate + "T00:00:00");
        until = new Date(toDate + "T23:59:59");
      } else {
        const days = Number(range);
        since = new Date(); since.setDate(since.getDate() - days);
      }
      try {
        // Cache-first local load
        const [cachedSales, cachedProd, cachedCash] = await Promise.all([
          localInvoices(storeId, { since, until, locationId }),
          localProducts(storeId),
          localCashTransactions(storeId, { since, until, locationId }),
        ]);
        // A newer run (new range, new location, or a fresh save) wins: an old
        // request resolving late must not overwrite fresher local data.
        if (cancelled) return;
        setSales(cachedSales);
        setProducts(cachedProd);
        setCashTx(cachedCash);
        setLoading(false);

        // Background refresh if online
        if (typeof navigator !== "undefined" && navigator.onLine !== false) {
          let salesQ = supabase.from("zra_invoices").select("*").gte("created_at", since.toISOString()).order("created_at", { ascending: false });
          if (until) salesQ = salesQ.lte("created_at", until.toISOString());
          if (locFilter) salesQ = salesQ.eq("location_id", locFilter);
          let cashQ = supabase.from("cash_transactions").select("*").gte("created_at", since.toISOString()).order("created_at", { ascending: false });
          if (until) cashQ = cashQ.lte("created_at", until.toISOString());
          if (locFilter) cashQ = cashQ.eq("location_id", locFilter);
          const [sRes, pRes, cRes, uRes] = await Promise.all([
            salesQ,
            supabase.from("zra_products").select("*").eq("archive", false),
            cashQ,
            supabase.from("user_profiles").select("id, full_name, email, role").eq("is_active", true).order("full_name", { ascending: true }),
          ]);
          if (cancelled) return;
          if (!sRes.error) {
            // Merge instead of replace: a sale rung up offline is in Dexie but
            // not on the server yet, so replacing would make it vanish from the
            // reports until the outbox drains.
            const serverSales = (sRes.data as ZraInvoice[]) ?? [];
            const serverIds = new Set(serverSales.map((s) => s.id));
            const localOnly = cachedSales.filter((s) => !serverIds.has(s.id));
            setSales(
              [...serverSales, ...localOnly].sort((a, b) =>
                String(b.created_at).localeCompare(String(a.created_at)),
              ),
            );
          }
          if (!pRes.error) setProducts((pRes.data as ZraProduct[]) ?? []);
          if (!cRes.error) {
            // Same rule as sales: a pay-in recorded offline lives only in Dexie
            // until the outbox drains, so keep local-only rows instead of
            // replacing them with the server list.
            const serverCash = (cRes.data as CashTransaction[]) ?? [];
            const serverIds = new Set(serverCash.map((c) => c.id));
            const localOnly = cachedCash.filter((c) => !serverIds.has(c.id));
            setCashTx(
              [...serverCash, ...localOnly].sort((a, b) =>
                String(b.created_at).localeCompare(String(a.created_at)),
              ),
            );
          }
          if (!uRes.error) setStaff((uRes.data as { id: string; full_name: string; email: string; role: string }[]) ?? []);
        }
      } catch {
        // Offline
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [locationId, range, fromDate, toDate, refreshKey]);

  if (loading) return <PageSkeleton />;

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar gap-2">
        <div>
          <p className="eyebrow">Insights · Performance</p>
          <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900">Management</h2>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
            {(["7", "30", "90", "custom"] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${range === r ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}
              >
                {r === "custom" ? "Custom" : r === "7" ? "7 days" : r === "30" ? "30 days" : "90 days"}
              </button>
            ))}
          </div>
        </div>
      </div>
      {range === "custom" && (
        <div className="flex flex-shrink-0 flex-wrap items-center gap-3 border-b border-ink-200 bg-ink-50 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-ink-500">From</label>
            <input type="date" className="input w-auto text-xs" value={fromDate} max={toDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-ink-300"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-ink-500">To</label>
            <input type="date" className="input w-auto text-xs" value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          <span className="ml-auto text-xs text-ink-400">
            {fromDate && toDate
              ? `${Math.ceil((new Date(toDate).getTime() - new Date(fromDate).getTime()) / 86400000) + 1} day(s) selected`
              : "Select both dates"}
          </span>
        </div>
      )}
      <div className="flex flex-shrink-0 gap-1 overflow-x-auto border-b border-ink-200 bg-ink-50 px-4 py-2">
        {SUB_TABS.map((t) => (
          <button key={t.id} onClick={() => setSub(t.id)} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition ${sub === t.id ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-700"}`}>{t.label}</button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-5xl">
          {sub === "overview" && <OverviewReport sales={sales} products={products} cashTx={cashTx} />}
          {sub === "sales" && <SalesReport sales={sales} toasts={toasts} />}
          {sub === "products" && <ProductReport products={products} sales={sales} toasts={toasts} />}
          {sub === "inventory" && <InventoryReport products={products} toasts={toasts} />}
          {sub === "expenses" && <ExpenseReport cashTx={cashTx} toasts={toasts} locationId={locFilter} onChanged={() => setRefreshKey((k) => k + 1)} />}
          {sub === "cash" && <CashReport cashTx={cashTx} toasts={toasts} locationId={locFilter} onChanged={() => setRefreshKey((k) => k + 1)} />}
          {sub === "company" && <CompanyReport sales={sales} products={products} cashTx={cashTx} toasts={toasts} />}
          {sub === "shift" && <ShiftReport sales={sales} cashTx={cashTx} toasts={toasts} />}
          {sub === "tax" && <TaxReport sales={sales} toasts={toasts} />}
          {sub === "staff" && <StaffReport sales={sales} cashTx={cashTx} staff={staff} toasts={toasts} />}
          {sub === "receipts" && <ReceiptsReport sales={sales} toasts={toasts} />}
          {sub === "accounting" && <AccountingView toasts={toasts} />}
          {sub === "payroll" && <PayrollView toasts={toasts} />}
          {sub === "locations" && <LocationsPanel toasts={toasts} />}
          {sub === "audit" && <AuditLogPanel toasts={toasts} />}
        </div>
      </div>
    </div>
  );
}

/* ---------- Overview ---------- */

function OverviewReport({ sales, products, cashTx }: { sales: ZraInvoice[]; products: ZraProduct[]; cashTx: CashTransaction[] }) {
  const totalSales = sales.reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const totalTax = sales.reduce((s, x) => s + (x.tot_tax_amt ?? 0), 0);
  const totalNet = sales.reduce((s, x) => s + (x.tot_taxbl_amt ?? 0), 0);
  const expenses = cashTx.filter((t) => t.type === "expense").reduce((s, x) => s + Number(x.amount), 0);
  const payOut = cashTx.filter((t) => t.type === "pay_out").reduce((s, x) => s + Number(x.amount), 0);
  const payIn = cashTx.filter((t) => t.type === "pay_in").reduce((s, x) => s + Number(x.amount), 0);
  const invValue = products.reduce((s, p) => s + (Number(p.cost_price) || 0) * Number(p.stock_quantity ?? 0), 0);
  const invRetail = products.reduce((s, p) => s + Number(p.selling_incl || 0) * Number(p.stock_quantity ?? 0), 0);
  const netCash = payIn - payOut - expenses;

  const daily = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sales) {
      const d = s.created_at.slice(0, 10);
      map.set(d, (map.get(d) ?? 0) + (s.tot_amt ?? 0));
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
  }, [sales]);

  const maxDaily = Math.max(...daily.map((d) => d[1]), 1);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total sales" value={formatMoney(totalSales)} sub={`${sales.length} transactions`} />
        <StatCard label="VAT collected" value={formatMoney(totalTax)} sub="All categories" />
        <StatCard label="Net taxable" value={formatMoney(totalNet)} sub="Excluding VAT" />
        <StatCard label="Expenses" value={formatMoney(expenses)} sub={`${cashTx.filter((t) => t.type === "expense").length} entries`} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Pay in" value={formatMoney(payIn)} sub="Cash added to till" color="emerald" />
        <StatCard label="Pay out" value={formatMoney(payOut)} sub="Cash removed" color="amber" />
        <StatCard label="Net cash flow" value={formatMoney(netCash)} sub="In minus out minus expenses" color={netCash >= 0 ? "emerald" : "rose"} />
        <StatCard label="Inventory value" value={formatMoney(invValue)} sub={`Retail: ${formatMoney(invRetail)}`} />
      </div>
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-semibold text-ink-900">Daily sales trend</h3>
        {daily.length === 0 ? <EmptyState title="No sales data" /> : (
          <div className="flex h-48 items-end gap-1.5">
            {daily.map(([day, total]) => (
              <div key={day} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex w-full flex-1 items-end">
                  <div className="w-full rounded-t bg-brand-500 transition-all hover:bg-brand-600" style={{ height: `${Math.max(2, (total / maxDaily) * 100)}%` }} title={`${formatShortDate(day)}: ${formatMoney(total)}`} />
                </div>
                <span className="hidden text-[10px] text-ink-400 sm:inline">{formatShortDate(day).slice(0, 6)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Sales Report ---------- */

function SalesReport({ sales, toasts }: { sales: ZraInvoice[]; toasts: Toasts }) {
  const reportRows = sales.map((s) => ({
    date: formatDate(s.created_at), local_id: s.localid, items: s.tot_item_cnt ?? s.lines.length,
    taxable: s.tot_taxbl_amt ?? 0, vat: s.tot_tax_amt ?? 0, total: s.tot_amt ?? 0,
    status: s.sale_status, mrc: s.mrc_no ?? "", customer: s.customer_id ?? "",
  }));

  const total = sales.reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const tax = sales.reduce((s, x) => s + (x.tot_tax_amt ?? 0), 0);

  return (
    <div className="space-y-4">
      <ReportHeader title="Sales Report" count={sales.length} rows={reportRows} filename="sales-report.xlsx" sheetName="Sales" onExported={() => toasts.success("Sales report exported")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total sales" value={formatMoney(total)} sub={`${sales.length} transactions`} />
        <StatCard label="VAT collected" value={formatMoney(tax)} sub="All transactions" />
        <StatCard label="Avg sale" value={formatMoney(sales.length ? total / sales.length : 0)} sub="Per transaction" />
        <StatCard label="Fiscalised" value={String(sales.filter((s) => s.sale_status === "fiscalised").length)} sub="ZRA compliant" />
      </div>
      {sales.length === 0 ? <EmptyState title="No sales in this period" /> : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-4 py-2 font-medium">Receipt</th>
                  <th className="px-4 py-2 text-right font-medium">Items</th>
                  <th className="px-4 py-2 text-right font-medium">Taxable</th>
                  <th className="px-4 py-2 text-right font-medium">VAT</th>
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {sales.slice(0, 100).map((s) => (
                  <tr key={s.id} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 text-ink-600">{formatDate(s.created_at)}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-ink-500">{s.localid.slice(0, 10)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-700">{s.tot_item_cnt ?? s.lines.length}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(s.tot_taxbl_amt ?? 0)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(s.tot_tax_amt ?? 0)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(s.tot_amt ?? 0)}</td>
                    <td className="px-4 py-2.5"><span className={`chip ${s.sale_status === "fiscalised" ? "bg-brand-100 text-brand-700" : "bg-amber-100 text-amber-700"}`}>{s.sale_status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sales.length > 100 && <p className="px-4 py-2 text-xs text-ink-400">Showing first 100 of {sales.length}. Export for full data.</p>}
        </div>
      )}
    </div>
  );
}

/* ---------- Product Report ---------- */

function ProductReport({ products, sales, toasts }: { products: ZraProduct[]; sales: ZraInvoice[]; toasts: Toasts }) {
  const reportRows = products.map((p) => ({
    name: p.name, plu: p.plu, barcode: p.bar_code ?? "", department: p.department ?? "",
    vat_cat: p.vat_cat, price: p.selling_incl, cost: p.cost_price ?? 0,
    stock: p.stock_quantity, reorder_point: p.reorder_point ?? 0,
    zra_registered: p.zra_registered, status: p.item_status,
  }));

  const productSales = useMemo(() => {
    const map = new Map<string, { qty: number; total: number }>();
    for (const s of sales) for (const l of s.lines) {
      const key = l.plu;
      const cur = map.get(key) ?? { qty: 0, total: 0 };
      cur.qty += l.qty; cur.total += l.lineTotal ?? 0;
      map.set(key, cur);
    }
    return map;
  }, [sales]);

  const totalValue = products.reduce((s, p) => s + (Number(p.cost_price) || 0) * Number(p.stock_quantity ?? 0), 0);
  const totalRetail = products.reduce((s, p) => s + Number(p.selling_incl || 0) * Number(p.stock_quantity ?? 0), 0);

  return (
    <div className="space-y-4">
      <ReportHeader title="Product Report" count={products.length} rows={reportRows} filename="product-report.xlsx" sheetName="Products" onExported={() => toasts.success("Product report exported")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total products" value={String(products.length)} sub="Active SKUs" />
        <StatCard label="Inventory cost" value={formatMoney(totalValue)} sub="At cost price" />
        <StatCard label="Retail value" value={formatMoney(totalRetail)} sub="At selling price" />
        <StatCard label="Registered" value={String(products.filter((p) => p.zra_registered).length)} sub="ZRA registered" />
      </div>
      {products.length === 0 ? <EmptyState title="No products" /> : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-4 py-2 font-medium">PLU</th>
                  <th className="px-4 py-2 text-right font-medium">Price</th>
                  <th className="px-4 py-2 text-right font-medium">Cost</th>
                  <th className="px-4 py-2 text-right font-medium">Stock</th>
                  <th className="px-4 py-2 text-right font-medium">Sold</th>
                  <th className="px-4 py-2 text-right font-medium">Revenue</th>
                  <th className="px-4 py-2 font-medium">ZRA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {products.slice(0, 100).map((p) => {
                  const sold = productSales.get(p.plu);
                  return (
                    <tr key={p.id} className="hover:bg-ink-50">
                      <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                      <td className="px-4 py-2.5 text-ink-600">{p.plu}</td>
                      <td className="px-4 py-2.5 text-right text-ink-700">{formatMoney(p.selling_incl)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(Number(p.cost_price) || 0)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-700">{p.stock_quantity.toFixed(0)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-600">{sold?.qty ?? 0}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(sold?.total ?? 0)}</td>
                      <td className="px-4 py-2.5">{p.zra_registered ? <span className="chip bg-brand-100 text-brand-700">Yes</span> : <span className="chip bg-amber-100 text-amber-700">No</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {products.length > 100 && <p className="px-4 py-2 text-xs text-ink-400">Showing first 100 of {products.length}. Export CSV for full data.</p>}
        </div>
      )}
    </div>
  );
}

/* ---------- Inventory Report ---------- */

function InventoryReport({ products, toasts }: { products: ZraProduct[]; toasts: Toasts }) {
  const reportRows = products.map((p) => ({
    name: p.name, plu: p.plu, barcode: p.bar_code ?? "", department: p.department ?? "",
    stock: p.stock_quantity, reorder_point: p.reorder_point ?? 0, min_stock: p.min_stock ?? 0,
    max_stock: p.max_stock ?? 0, cost_price: p.cost_price ?? 0, selling_price: p.selling_incl,
    stock_value: (Number(p.cost_price) || 0) * Number(p.stock_quantity ?? 0),
    retail_value: Number(p.selling_incl || 0) * Number(p.stock_quantity ?? 0),
  }));

  const lowStock = products.filter((p) => Number(p.stock_quantity) <= (Number(p.reorder_point) || 0) && (Number(p.reorder_point) || 0) > 0);
  const outStock = products.filter((p) => Number(p.stock_quantity) <= 0);
  const totalValue = products.reduce((s, p) => s + (Number(p.cost_price) || 0) * Number(p.stock_quantity ?? 0), 0);

  return (
    <div className="space-y-4">
      <ReportHeader title="Inventory Report" count={products.length} rows={reportRows} filename="inventory-report.xlsx" sheetName="Inventory" onExported={() => toasts.success("Inventory report exported")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total SKUs" value={String(products.length)} sub="Active products" />
        <StatCard label="Inventory value" value={formatMoney(totalValue)} sub="At cost price" />
        <StatCard label="Low stock" value={String(lowStock.length)} sub="At or below reorder" color="amber" />
        <StatCard label="Out of stock" value={String(outStock.length)} sub="Zero on hand" color="rose" />
      </div>
      {lowStock.length > 0 && (
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">Low stock alerts</h3>
          <div className="space-y-2">
            {lowStock.map((p) => (
              <div key={p.id} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate text-sm text-ink-800">{p.name}</span>
                <span className="flex-shrink-0 text-xs text-ink-400">Reorder at {p.reorder_point}</span>
                <span className="flex-shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">{Number(p.stock_quantity).toFixed(0)} left</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {products.length === 0 ? <EmptyState title="No inventory data" /> : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-4 py-2 font-medium">PLU</th>
                  <th className="px-4 py-2 text-right font-medium">Stock</th>
                  <th className="px-4 py-2 text-right font-medium">Reorder</th>
                  <th className="px-4 py-2 text-right font-medium">Cost</th>
                  <th className="px-4 py-2 text-right font-medium">Value</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {products.slice(0, 100).map((p) => {
                  const qty = Number(p.stock_quantity);
                  const reorder = Number(p.reorder_point) || 0;
                  const status = qty <= 0 ? "out" : qty <= reorder && reorder > 0 ? "low" : "ok";
                  return (
                    <tr key={p.id} className="hover:bg-ink-50">
                      <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                      <td className="px-4 py-2.5 text-ink-600">{p.plu}</td>
                      <td className="px-4 py-2.5 text-right text-ink-700">{qty.toFixed(0)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-400">{reorder}</td>
                      <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(Number(p.cost_price) || 0)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney((Number(p.cost_price) || 0) * qty)}</td>
                      <td className="px-4 py-2.5"><span className={`chip ${status === "out" ? "bg-rose-100 text-rose-700" : status === "low" ? "bg-amber-100 text-amber-700" : "bg-brand-100 text-brand-700"}`}>{status === "out" ? "Out" : status === "low" ? "Low" : "OK"}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {products.length > 100 && <p className="px-4 py-2 text-xs text-ink-400">Showing first 100 of {products.length}. Export CSV for full data.</p>}
        </div>
      )}
    </div>
  );
}

/* ---------- Expense Report ---------- */

const EXPENSE_CATEGORIES = ["Rent", "Utilities", "Supplies", "Transport", "Salaries", "Maintenance", "Marketing", "Other"];

function ExpenseReport({ cashTx, toasts, locationId, onChanged }: { cashTx: CashTransaction[]; toasts: Toasts; locationId: string | null; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const expenses = cashTx.filter((t) => t.type === "expense");
  const total = expenses.reduce((s, x) => s + Number(x.amount), 0);

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of expenses) map.set(e.category || "Uncategorized", (map.get(e.category || "Uncategorized") ?? 0) + Number(e.amount));
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [expenses]);
  const maxCat = Math.max(...byCategory.map((c) => c[1]), 1);

  const reportRows = expenses.map((e) => ({
    date: formatDate(e.created_at), category: e.category, description: e.description,
    amount: e.amount, reference: e.reference ?? "",
  }));

  return (
    <div className="space-y-4">
      <ReportHeader title="Expense Report" count={expenses.length} rows={reportRows} filename="expense-report.xlsx" sheetName="Expenses" onExported={() => toasts.success("Expense report exported")} onAdd={() => setAdding(true)} addLabel="Add expense" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Total expenses" value={formatMoney(total)} sub={`${expenses.length} entries`} color="rose" />
        <StatCard label="Categories" value={String(byCategory.length)} sub="Distinct categories" />
        <StatCard label="Avg per entry" value={formatMoney(expenses.length ? total / expenses.length : 0)} sub="Average expense" />
      </div>
      {byCategory.length > 0 && (
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">Expenses by category</h3>
          <div className="space-y-2">
            {byCategory.map(([cat, amt]) => (
              <div key={cat} className="flex items-center gap-3">
                <span className="w-28 flex-shrink-0 truncate text-sm text-ink-700">{cat}</span>
                <div className="h-6 flex-1 overflow-hidden rounded bg-ink-100">
                  <div className="h-full rounded bg-rose-400" style={{ width: `${(amt / maxCat) * 100}%` }} />
                </div>
                <span className="w-24 flex-shrink-0 text-right text-sm font-semibold text-ink-900">{formatMoney(amt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {expenses.length === 0 ? <EmptyState title="No expenses recorded" description="Add expenses to track your operational costs." /> : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-xs text-ink-500">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">Category</th>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {expenses.map((e) => (
                <tr key={e.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 text-ink-600">{formatDate(e.created_at)}</td>
                  <td className="px-4 py-2.5"><span className="chip bg-rose-100 text-rose-700">{e.category || "Other"}</span></td>
                  <td className="px-4 py-2.5 text-ink-700">{e.description}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(Number(e.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <CashTxForm type="expense" toasts={toasts} locationId={locationId} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged(); }} />}
    </div>
  );
}

/* ---------- Pay In / Pay Out ---------- */

function CashReport({ cashTx, toasts, locationId, onChanged }: { cashTx: CashTransaction[]; toasts: Toasts; locationId: string | null; onChanged: () => void }) {
  const [adding, setAdding] = useState<CashTxType | null>(null);
  const payIn = cashTx.filter((t) => t.type === "pay_in");
  const payOut = cashTx.filter((t) => t.type === "pay_out");
  const expenses = cashTx.filter((t) => t.type === "expense");
  const payInTotal = payIn.reduce((s, x) => s + Number(x.amount), 0);
  const payOutTotal = payOut.reduce((s, x) => s + Number(x.amount), 0);
  const expenseTotal = expenses.reduce((s, x) => s + Number(x.amount), 0);

  const reportRows = cashTx.map((t) => ({
    date: formatDate(t.created_at), type: t.type, category: t.category,
    description: t.description, amount: t.amount, reference: t.reference ?? "",
  }));

  return (
    <div className="space-y-4">
      <ReportHeader title="Pay In / Pay Out" count={cashTx.length} rows={reportRows} filename="cash-transactions.xlsx" sheetName="Cash" onExported={() => toasts.success("Cash transactions exported")} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink-900">Pay In</h3>
            <button className="btn-primary text-xs" onClick={() => setAdding("pay_in")}>+ Pay In</button>
          </div>
          <p className="text-2xl font-bold text-emerald-600">{formatMoney(payInTotal)}</p>
          <p className="mt-0.5 text-xs text-ink-400">{payIn.length} entries</p>
        </div>
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink-900">Pay Out</h3>
            <button className="btn-primary text-xs" onClick={() => setAdding("pay_out")}>+ Pay Out</button>
          </div>
          <p className="text-2xl font-bold text-amber-600">{formatMoney(payOutTotal)}</p>
          <p className="mt-0.5 text-xs text-ink-400">{payOut.length} entries</p>
        </div>
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink-900">Expenses</h3>
          </div>
          <p className="text-2xl font-bold text-rose-600">{formatMoney(expenseTotal)}</p>
          <p className="mt-0.5 text-xs text-ink-400">{expenses.length} entries</p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <StatCard label="Net cash flow" value={formatMoney(payInTotal - payOutTotal - expenseTotal)} sub="In - Out - Expenses" color={payInTotal - payOutTotal - expenseTotal >= 0 ? "emerald" : "rose"} />
        <StatCard label="Total transactions" value={String(cashTx.length)} sub="All cash movements" />
      </div>
      {cashTx.length === 0 ? <EmptyState title="No cash transactions" description="Record pay in, pay out, or expenses to track your cash flow." /> : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-xs text-ink-500">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Description</th>
                <th className="px-4 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {cashTx.map((t) => (
                <tr key={t.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 text-ink-600">{formatDate(t.created_at)}</td>
                  <td className="px-4 py-2.5">
                    <span className={`chip ${t.type === "pay_in" ? "bg-emerald-100 text-emerald-700" : t.type === "pay_out" ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700"}`}>{t.type.replace("_", " ")}</span>
                  </td>
                  <td className="px-4 py-2.5 text-ink-700">{t.description}{t.category && <span className="ml-1 text-xs text-ink-400">({t.category})</span>}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(Number(t.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <CashTxForm type={adding} toasts={toasts} locationId={locationId} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); onChanged(); }} />}
    </div>
  );
}

/* ---------- Cash Transaction Form ---------- */

function CashTxForm({ type, toasts, locationId, onClose, onSaved }: { type: CashTxType; toasts: Toasts; locationId: string | null; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState(type === "expense" ? EXPENSE_CATEGORIES[0] : "");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const amt = Number(amount);
    if (!amt || amt <= 0) { toasts.error("Enter a valid amount"); return; }
    if (!description.trim()) { toasts.error("Description is required"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    try {
      // Who recorded it is a nice-to-have; the row must still save offline.
      const userId = (await supabase.auth.getUser().catch(() => null))?.data.user?.id ?? null;
      await queueCashTransaction(storeId, {
        type,
        amount: amt,
        category: type === "expense" ? category : "",
        description: description.trim(),
        reference: reference.trim() || null,
        locationId,
        createdBy: userId,
      });
      toasts.success(type === "pay_in" ? "Pay in recorded" : type === "pay_out" ? "Pay out recorded" : "Expense recorded");
      onSaved();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not record transaction");
    } finally {
      setSaving(false);
    }
  };

  const title = type === "pay_in" ? "Record Pay In" : type === "pay_out" ? "Record Pay Out" : "Add Expense";

  return (
    <Modal open onClose={onClose} title={title} size="sm">
      <div className="space-y-3">
        <div>
          <span className="label">Amount (ZMW) *</span>
          <input className="input" aria-label="Amount" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        {type === "expense" && (
          <div>
            <span className="label">Category</span>
            <select className="input" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        )}
        <div>
          <span className="label">Description *</span>
          <input className="input" aria-label="Description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={type === "expense" ? "What was this for?" : "Reason for cash movement"} />
        </div>
        <div>
          <span className="label">Reference (optional)</span>
          <input className="input" aria-label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Receipt no, invoice no, etc." />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}Save</button>
      </div>
    </Modal>
  );
}

/* ---------- Shared ---------- */

function ReportHeader({
  title,
  count,
  rows,
  filename,
  sheetName,
  onAdd,
  addLabel,
  onExported,
}: {
  title: string;
  count: number;
  rows: Record<string, unknown>[];
  filename: string;
  sheetName?: string;
  onAdd?: () => void;
  addLabel?: string;
  onExported?: () => void;
}) {
  const handleCsv = () => {
    downloadCSV(filename.replace(/\.xlsx$/i, ".csv"), toCSV(rows));
    onExported?.();
  };
  const handleExcel = async () => {
    await downloadXlsx(filename, sheetName ?? title, rows);
    onExported?.();
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-lg font-semibold text-ink-900">{title}</h3>
      <span className="text-xs text-ink-400">({count})</span>
      <div className="ml-auto flex gap-2">
        {onAdd && <button className="btn-primary text-xs" onClick={onAdd}>{addLabel}</button>}
        <button className="btn-outline text-xs" onClick={handleCsv}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M7 10l5 5 5-5" /><path d="M12 15V3" /></svg>
          Export CSV
        </button>
        <button className="btn-outline text-xs" onClick={handleExcel}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M7 10l5 5 5-5" /><path d="M12 15V3" /></svg>
          Export Excel
        </button>
      </div>
    </div>
  );
}

/* ---------- Company Report ---------- */

function CompanyReport({ sales, products, cashTx, toasts }: { sales: ZraInvoice[]; products: ZraProduct[]; cashTx: CashTransaction[]; toasts: Toasts }) {
  const totalSales = sales.filter((s) => !s.refund).reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const totalRefunds = sales.filter((s) => s.refund).reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const totalTax = sales.reduce((s, x) => s + (x.tot_tax_amt ?? 0), 0);
  const totalNet = sales.reduce((s, x) => s + (x.tot_taxbl_amt ?? 0), 0);
  const expenses = cashTx.filter((t) => t.type === "expense").reduce((s, x) => s + Number(x.amount), 0);
  const payIn = cashTx.filter((t) => t.type === "pay_in").reduce((s, x) => s + Number(x.amount), 0);
  const payOut = cashTx.filter((t) => t.type === "pay_out").reduce((s, x) => s + Number(x.amount), 0);
  const invCost = products.reduce((s, p) => s + (Number(p.cost_price) || 0) * Number(p.stock_quantity ?? 0), 0);
  const invRetail = products.reduce((s, p) => s + Number(p.selling_incl || 0) * Number(p.stock_quantity ?? 0), 0);
  const grossProfit = totalSales - totalRefunds - expenses;
  const netCash = payIn - payOut - expenses;

  const reportRows = [{
    total_sales: totalSales, refunds: totalRefunds, net_sales: totalSales - totalRefunds,
    vat_collected: totalTax, net_taxable: totalNet, expenses, pay_in: payIn, pay_out: payOut,
    net_cash_flow: netCash, inventory_cost: invCost, inventory_retail: invRetail,
    gross_profit: grossProfit, transaction_count: sales.length,
  }];

  return (
    <div className="space-y-4">
      <ReportHeader title="Company Report" count={sales.length} rows={reportRows} filename="company-report.xlsx" sheetName="Company" onExported={() => toasts.success("Company report exported")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Gross sales" value={formatMoney(totalSales)} sub={`${sales.filter((s) => !s.refund).length} transactions`} />
        <StatCard label="Refunds" value={formatMoney(totalRefunds)} sub={`${sales.filter((s) => s.refund).length} refunds`} color="rose" />
        <StatCard label="Net sales" value={formatMoney(totalSales - totalRefunds)} sub="After refunds" color="emerald" />
        <StatCard label="VAT collected" value={formatMoney(totalTax)} sub="All categories" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Expenses" value={formatMoney(expenses)} sub="Operating costs" color="rose" />
        <StatCard label="Gross profit" value={formatMoney(grossProfit)} sub="Sales minus expenses" color={grossProfit >= 0 ? "emerald" : "rose"} />
        <StatCard label="Net cash flow" value={formatMoney(netCash)} sub="In minus out" color={netCash >= 0 ? "emerald" : "rose"} />
        <StatCard label="Inventory value" value={formatMoney(invCost)} sub={`Retail: ${formatMoney(invRetail)}`} />
      </div>
      <div className="card p-4">
        <h3 className="mb-3 text-sm font-semibold text-ink-900">Summary breakdown</h3>
        <div className="space-y-2">
          <SummaryRow label="Total sales (gross)" value={formatMoney(totalSales)} />
          <SummaryRow label="Less refunds" value={`- ${formatMoney(totalRefunds)}`} />
          <SummaryRow label="Net sales" value={formatMoney(totalSales - totalRefunds)} bold />
          <div className="my-1 border-t border-ink-100" />
          <SummaryRow label="VAT collected" value={formatMoney(totalTax)} />
          <SummaryRow label="Net taxable amount" value={formatMoney(totalNet)} />
          <div className="my-1 border-t border-ink-100" />
          <SummaryRow label="Total expenses" value={formatMoney(expenses)} />
          <SummaryRow label="Pay in" value={formatMoney(payIn)} />
          <SummaryRow label="Pay out" value={formatMoney(payOut)} />
          <SummaryRow label="Net cash flow" value={formatMoney(netCash)} bold />
        </div>
      </div>
    </div>
  );
}

function SummaryRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className={`text-sm ${bold ? "font-semibold text-ink-900" : "text-ink-600"}`}>{label}</span>
      <span className={`text-sm ${bold ? "font-bold text-ink-900" : "font-medium text-ink-700"}`}>{value}</span>
    </div>
  );
}

/* ---------- Shift Report ---------- */

function ShiftReport({ sales, cashTx, toasts }: { sales: ZraInvoice[]; cashTx: CashTransaction[]; toasts: Toasts }) {
  const { locationId, activeLocation } = useActiveLocation();
  const storeId = getActiveStoreId();
  const [shiftDate, setShiftDate] = useState(new Date().toISOString().slice(0, 10));
  const [cashier, setCashier] = useState("all");
  const [openingFloat, setOpeningFloat] = useState("0.00");
  const [countedCash, setCountedCash] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [printingZ, setPrintingZ] = useState(false);
  const { closures, reload } = useShiftClosures(
    storeId,
    locationId && locationId !== "all" ? locationId : null,
  );

  const cashiers = useMemo(() => {
    const s = new Set<string>();
    sales.forEach((x) => x.user_name && s.add(x.user_name));
    return Array.from(s).sort();
  }, [sales]);

  const shiftSales = useMemo(() => {
    return sales.filter((s) => {
      if (s.created_at.slice(0, 10) !== shiftDate) return false;
      if (cashier !== "all" && s.user_name !== cashier) return false;
      return true;
    });
  }, [sales, shiftDate, cashier]);

  const shiftCash = useMemo(() => {
    return cashTx.filter((t) => {
      if (t.created_at.slice(0, 10) !== shiftDate) return false;
      return true;
    });
  }, [cashTx, shiftDate]);

  const totalSales = shiftSales.filter((s) => !s.refund).reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const totalRefunds = shiftSales.filter((s) => s.refund).reduce((s, x) => s + (x.tot_amt ?? 0), 0);
  const totalTax = shiftSales.reduce((s, x) => s + (x.tot_tax_amt ?? 0), 0);
  const itemCount = shiftSales.reduce((s, x) => s + (x.tot_item_cnt ?? x.lines.length), 0);
  const expenses = shiftCash.filter((t) => t.type === "expense").reduce((s, x) => s + Number(x.amount), 0);
  const payIn = shiftCash.filter((t) => t.type === "pay_in").reduce((s, x) => s + Number(x.amount), 0);
  const payOut = shiftCash.filter((t) => t.type === "pay_out").reduce((s, x) => s + Number(x.amount), 0);

  const cashSales = shiftSales.reduce((sum, sale) => sum + invoiceCash(sale), 0);
  const totals = shiftCashTotals({
    openingFloat: Number(openingFloat) || 0,
    cashSales,
    payIn,
    payOut,
    expenses,
    countedCash: Number(countedCash) || 0,
  });
  const varianceLabel = totals.overShort === "balanced" ? "Balanced" : totals.overShort === "over" ? "Over" : "Short";
  const varianceColor = totals.overShort === "over" ? "emerald" : totals.overShort === "short" ? "rose" : undefined;
  const canClose = countedCash.trim() !== "" && Number(countedCash) >= 0;
  const dayClosures = closures.filter((closure) => closure.shift_date === shiftDate);
  const openedAt = shiftSales.length > 0
    ? shiftSales.reduce((earliest, sale) => (sale.created_at < earliest ? sale.created_at : earliest), shiftSales[0].created_at)
    : `${shiftDate}T00:00:00.000Z`;

  const handleCloseShift = async () => {
    if (!storeId || !canClose) return;
    setClosing(true);
    try {
      await closeShift(storeId, {
        store_id: storeId,
        location_id: locationId && locationId !== "all" ? locationId : null,
        cashier_name: cashier === "all" ? "All cashiers" : cashier,
        shift_date: shiftDate,
        opened_at: openedAt,
        closed_at: new Date().toISOString(),
        opening_float: Number(openingFloat) || 0,
        cash_sales: cashSales,
        pay_in: payIn,
        pay_out: payOut,
        expenses,
        expected_cash: totals.expectedCash,
        counted_cash: Number(countedCash) || 0,
        variance: totals.variance,
        note: null,
      });
      await reload();
      setConfirmOpen(false);
      toasts.success("Shift closed");
    } catch {
      toasts.error("Could not close the shift");
    } finally {
      setClosing(false);
    }
  };

  const reportRows = shiftSales.map((s) => ({
    time: formatDate(s.created_at), cashier: s.user_name, items: s.tot_item_cnt ?? s.lines.length,
    total: s.tot_amt ?? 0, tax: s.tot_tax_amt ?? 0, status: s.sale_status, refund: s.refund,
  }));

  const handlePrintZ = async () => {
    setPrintingZ(true);
    try {
      const printer = await loadPrinterSettings();
      const result = await printZReport(
        {
          shiftDate,
          locationName: activeLocation?.name ?? null,
          cashierName: cashier === "all" ? "All cashiers" : cashier,
          openedAt,
          closedAt: new Date().toISOString(),
          openingFloat: Number(openingFloat) || 0,
          transactionCount: shiftSales.length,
          itemCount,
          grossSales: totalSales,
          refunds: totalRefunds,
          tax: totalTax,
          cashSales,
          payIn,
          payOut,
          expenses,
          expectedCash: totals.expectedCash,
          countedCash: Number(countedCash) || 0,
          variance: totals.variance,
        },
        printer,
      );
      if (result.ok) toasts.success("Z-report sent to printer");
      else toasts.error(result.message ?? "Could not print the Z-report");
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not print the Z-report");
    } finally {
      setPrintingZ(false);
    }
  };

  const handleExport = () => {
    downloadCSV(`shift-report-${shiftDate}.csv`, toCSV(reportRows));
    toasts.success("Shift report exported");
  };
  const handleExportExcel = async () => {
    await downloadXlsx(`shift-report-${shiftDate}.xlsx`, "Shift", reportRows);
    toasts.success("Shift report exported");
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold text-ink-900">Shift Report</h3>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input type="date" className="input w-auto text-xs" value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} />
          <select className="input w-auto text-xs" value={cashier} onChange={(e) => setCashier(e.target.value)}>
            <option value="all">All cashiers</option>
            {cashiers.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className="btn-outline text-xs" onClick={handleExport}>Export CSV</button>
          <button className="btn-outline text-xs" onClick={handleExportExcel}>Export Excel</button>
          <button className="btn-primary text-xs" onClick={() => void handlePrintZ()} disabled={printingZ}>
            {printingZ ? <Spinner size={14} /> : null} Print Z-report
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Shift sales" value={formatMoney(totalSales)} sub={`${shiftSales.filter((s) => !s.refund).length} transactions`} />
        <StatCard label="Refunds" value={formatMoney(totalRefunds)} sub={`${shiftSales.filter((s) => s.refund).length} refunds`} color="rose" />
        <StatCard label="VAT collected" value={formatMoney(totalTax)} sub="This shift" />
        <StatCard label="Items sold" value={String(itemCount)} sub="Total units" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Pay in" value={formatMoney(payIn)} sub="Cash added" color="emerald" />
        <StatCard label="Pay out" value={formatMoney(payOut)} sub="Cash removed" color="amber" />
        <StatCard label="Expenses" value={formatMoney(expenses)} sub="This shift" color="rose" />
        <StatCard label="Net cash" value={formatMoney(payIn - payOut - expenses)} sub="Shift cash flow" color={payIn - payOut - expenses >= 0 ? "emerald" : "rose"} />
      </div>
      <div className="card p-4">
        <h4 className="font-display text-sm font-bold text-ink-900">Cash reconciliation</h4>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="shift-opening-float" className="label">Opening float</label>
            <input
              id="shift-opening-float"
              className="input"
              type="number"
              step="0.01"
              inputMode="decimal"
              value={openingFloat}
              onChange={(e) => setOpeningFloat(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="shift-counted-cash" className="label">Counted cash</label>
            <input
              id="shift-counted-cash"
              className="input"
              type="number"
              step="0.01"
              inputMode="decimal"
              value={countedCash}
              onChange={(e) => setCountedCash(e.target.value)}
            />
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatCard label="Expected cash" value={formatMoney(totals.expectedCash)} sub="Float + cash in - cash out" />
          <StatCard label="Counted cash" value={formatMoney(Number(countedCash) || 0)} sub="Drawer count" />
          <StatCard label="Variance" value={formatMoney(totals.variance)} sub={varianceLabel} color={varianceColor} />
        </div>
        <div className="mt-3 flex justify-end">
          <button className="btn-primary text-xs" disabled={!canClose} onClick={() => setConfirmOpen(true)}>
            Close shift
          </button>
        </div>
      </div>
      <div className="card p-4">
        <h4 className="font-display text-sm font-bold text-ink-900">Closed shifts</h4>
        {dayClosures.length === 0 ? (
          <p className="mt-2 text-xs text-ink-400">No shifts closed yet</p>
        ) : (
          <ul aria-label="Closed shifts" className="mt-3 space-y-2">
            {dayClosures.map((closure) => (
              <li key={closure.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-100 px-3 py-2 text-sm">
                <span className="text-ink-600">{formatDate(closure.closed_at)}</span>
                <span className="text-ink-500">{closure.cashier_name}</span>
                <span className="font-semibold text-ink-900">Counted {formatMoney(closure.counted_cash)}</span>
                <span className={closure.variance < 0 ? "font-semibold text-rose-600" : closure.variance > 0 ? "font-semibold text-emerald-600" : "font-semibold text-ink-700"}>
                  Variance {formatMoney(closure.variance)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {shiftSales.length === 0 ? <EmptyState title="No sales for this shift" description="Try a different date or cashier." /> : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Time</th>
                  <th className="px-4 py-2 font-medium">Cashier</th>
                  <th className="px-4 py-2 text-right font-medium">Items</th>
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                  <th className="px-4 py-2 text-right font-medium">VAT</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {shiftSales.map((s) => (
                  <tr key={s.id} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 text-ink-600">{formatDate(s.created_at)}</td>
                    <td className="px-4 py-2.5 text-ink-700">{s.user_name}</td>
                    <td className="px-4 py-2.5 text-right text-ink-700">{s.tot_item_cnt ?? s.lines.length}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(s.tot_amt ?? 0)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(s.tot_tax_amt ?? 0)}</td>
                    <td className="px-4 py-2.5"><span className={`chip ${s.sale_status === "fiscalised" ? "bg-brand-100 text-brand-700" : "bg-amber-100 text-amber-700"}`}>{s.sale_status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Close shift" size="sm">
        <div className="space-y-2 text-sm text-ink-700">
          <div className="flex justify-between"><span>Shift date</span><span className="font-semibold text-ink-900">{shiftDate}</span></div>
          <div className="flex justify-between"><span>Cashier</span><span className="font-semibold text-ink-900">{cashier === "all" ? "All cashiers" : cashier}</span></div>
          <div className="flex justify-between"><span>Expected cash</span><span className="font-semibold text-ink-900">{formatMoney(totals.expectedCash)}</span></div>
          <div className="flex justify-between"><span>Counted cash</span><span className="font-semibold text-ink-900">{formatMoney(Number(countedCash) || 0)}</span></div>
          <div className="flex justify-between"><span>Variance</span><span className="font-semibold text-ink-900">{formatMoney(totals.variance)} ({varianceLabel})</span></div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-outline text-xs" onClick={() => setConfirmOpen(false)}>Cancel</button>
          <button className="btn-primary text-xs" disabled={closing} onClick={handleCloseShift}>Confirm close</button>
        </div>
      </Modal>
    </div>
  );
}

/* ---------- Tax Report ---------- */

function TaxReport({ sales, toasts }: { sales: ZraInvoice[]; toasts: Toasts }) {
  const totalTax = sales.reduce((s, x) => s + (x.tot_tax_amt ?? 0), 0);
  const totalTaxable = sales.reduce((s, x) => s + (x.tot_taxbl_amt ?? 0), 0);
  const totalGross = sales.reduce((s, x) => s + (x.tot_amt ?? 0), 0);

  const byVatCat = useMemo(() => {
    const map = new Map<string, { taxable: number; tax: number; gross: number; count: number }>();
    for (const s of sales) {
      for (const l of s.lines) {
        const p = l as { vat_cat?: string };
        const cat = p.vat_cat ?? "UNKNOWN";
        const cur = map.get(cat) ?? { taxable: 0, tax: 0, gross: 0, count: 0 };
        cur.taxable += (l.lineTotal ?? 0) / 1.16;
        cur.tax += (l.lineTotal ?? 0) - (l.lineTotal ?? 0) / 1.16;
        cur.gross += l.lineTotal ?? 0;
        cur.count += 1;
        map.set(cat, cur);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1].tax - a[0].localeCompare(a[0]));
  }, [sales]);

  const byDay = useMemo(() => {
    const map = new Map<string, { tax: number; taxable: number; gross: number }>();
    for (const s of sales) {
      const d = s.created_at.slice(0, 10);
      const cur = map.get(d) ?? { tax: 0, taxable: 0, gross: 0 };
      cur.tax += s.tot_tax_amt ?? 0;
      cur.taxable += s.tot_taxbl_amt ?? 0;
      cur.gross += s.tot_amt ?? 0;
      map.set(d, cur);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [sales]);

  const reportRows = byDay.map(([day, v]) => ({
    date: day, taxable: v.taxable, vat: v.tax, gross: v.gross,
  }));

  return (
    <div className="space-y-4">
      <ReportHeader title="Tax Report" count={sales.length} rows={reportRows} filename="tax-report.xlsx" sheetName="Tax" onExported={() => toasts.success("Tax report exported")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total VAT" value={formatMoney(totalTax)} sub="All transactions" />
        <StatCard label="Net taxable" value={formatMoney(totalTaxable)} sub="Excluding VAT" />
        <StatCard label="Gross sales" value={formatMoney(totalGross)} sub="Including VAT" />
        <StatCard label="Effective rate" value={`${totalTaxable > 0 ? ((totalTax / totalTaxable) * 100).toFixed(1) : 0}%`} sub="VAT / taxable" />
      </div>
      {byVatCat.length > 0 && (
        <div className="card p-4">
          <h3 className="mb-3 text-sm font-semibold text-ink-900">VAT by category</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Category</th>
                  <th className="px-4 py-2 text-right font-medium">Items</th>
                  <th className="px-4 py-2 text-right font-medium">Taxable</th>
                  <th className="px-4 py-2 text-right font-medium">VAT</th>
                  <th className="px-4 py-2 text-right font-medium">Gross</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {byVatCat.map(([cat, v]) => (
                  <tr key={cat} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 font-medium text-ink-900">{cat}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{v.count}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(v.taxable)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(v.tax)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-700">{formatMoney(v.gross)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {byDay.length > 0 && (
        <div className="card overflow-hidden">
          <h3 className="px-4 pt-4 text-sm font-semibold text-ink-900">Daily VAT breakdown</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-4 py-2 text-right font-medium">Taxable</th>
                  <th className="px-4 py-2 text-right font-medium">VAT</th>
                  <th className="px-4 py-2 text-right font-medium">Gross</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {byDay.map(([day, v]) => (
                  <tr key={day} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 text-ink-600">{formatShortDate(day)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(v.taxable)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(v.tax)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-700">{formatMoney(v.gross)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Staff Report ---------- */

function StaffReport({ sales, cashTx, staff, toasts }: { sales: ZraInvoice[]; cashTx: CashTransaction[]; staff: { id: string; full_name: string; email: string; role: string }[]; toasts: Toasts }) {
  const staffSales = useMemo(() => {
    const map = new Map<string, { name: string; count: number; total: number; tax: number; items: number; refunds: number }>();
    for (const s of sales) {
      const name = s.user_name || "unknown";
      const cur = map.get(name) ?? { name, count: 0, total: 0, tax: 0, items: 0, refunds: 0 };
      if (s.refund) { cur.refunds += 1; continue; }
      cur.count += 1;
      cur.total += s.tot_amt ?? 0;
      cur.tax += s.tot_tax_amt ?? 0;
      cur.items += s.tot_item_cnt ?? s.lines.length;
      map.set(name, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [sales]);

  const staffCash = useMemo(() => {
    const map = new Map<string, { name: string; payIn: number; payOut: number; expenses: number }>();
    for (const t of cashTx) {
      const name = t.created_by ?? "unknown";
      const cur = map.get(name) ?? { name, payIn: 0, payOut: 0, expenses: 0 };
      if (t.type === "pay_in") cur.payIn += Number(t.amount);
      else if (t.type === "pay_out") cur.payOut += Number(t.amount);
      else if (t.type === "expense") cur.expenses += Number(t.amount);
      map.set(name, cur);
    }
    return map;
  }, [cashTx]);

  const reportRows = staffSales.map((s) => ({
    cashier: s.name, transactions: s.count, items_sold: s.items,
    total_sales: s.total, vat_collected: s.tax, refunds: s.refunds,
  }));

  return (
    <div className="space-y-4">
      <ReportHeader title="Staff Report" count={staffSales.length} rows={reportRows} filename="staff-report.xlsx" sheetName="Staff" onExported={() => toasts.success("Staff report exported")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active staff" value={String(staff.length)} sub="Registered users" />
        <StatCard label="Cashiers with sales" value={String(staffSales.filter((s) => s.count > 0).length)} sub="Made transactions" />
        <StatCard label="Total staff sales" value={formatMoney(staffSales.reduce((s, x) => s + x.total, 0))} sub="All cashiers" />
        <StatCard label="Total refunds" value={String(staffSales.reduce((s, x) => s + x.refunds, 0))} sub="By all staff" color="rose" />
      </div>
      {staffSales.length === 0 ? <EmptyState title="No staff sales data" description="Sales will appear here once staff start making transactions." /> : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Cashier</th>
                  <th className="px-4 py-2 text-right font-medium">Transactions</th>
                  <th className="px-4 py-2 text-right font-medium">Items sold</th>
                  <th className="px-4 py-2 text-right font-medium">Total sales</th>
                  <th className="px-4 py-2 text-right font-medium">VAT collected</th>
                  <th className="px-4 py-2 text-right font-medium">Refunds</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {staffSales.map((s) => (
                  <tr key={s.name} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 font-medium text-ink-900">{s.name}</td>
                    <td className="px-4 py-2.5 text-right text-ink-700">{s.count}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{s.items}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(s.total)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{formatMoney(s.tax)}</td>
                    <td className="px-4 py-2.5 text-right text-ink-600">{s.refunds}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {staff.length > 0 && (
        <div className="card overflow-hidden">
          <h3 className="px-4 pt-4 text-sm font-semibold text-ink-900">Registered staff</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-4 py-2 font-medium">Email</th>
                  <th className="px-4 py-2 font-medium">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {staff.map((u) => (
                  <tr key={u.id} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 font-medium text-ink-900">{u.full_name}</td>
                    <td className="px-4 py-2.5 text-ink-600">{u.email}</td>
                    <td className="px-4 py-2.5"><span className="chip bg-ink-100 text-ink-700 capitalize">{u.role}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, sub, color }: { label: string; value: string; sub: string; color?: "emerald" | "amber" | "rose" }) {
  const colorClass = color === "emerald" ? "text-emerald-600" : color === "amber" ? "text-amber-600" : color === "rose" ? "text-rose-600" : "text-ink-900";
  return (
    <div className="card p-3 sm:p-4">
      <p className="text-xs font-medium text-ink-500">{label}</p>
      <p className={`mt-1 text-xl font-bold sm:text-2xl ${colorClass}`}>{value}</p>
      <p className="mt-0.5 text-xs text-ink-400">{sub}</p>
    </div>
  );
}

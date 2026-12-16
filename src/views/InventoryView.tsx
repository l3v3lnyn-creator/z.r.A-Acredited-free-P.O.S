import { useCallback, useEffect, useMemo, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { newId, type LocalStockTake, type LocalSupplier } from "../lib/db";
import { adjustStock, queueLocationSave, queueProductSave } from "../lib/repo/catalog";
import { queuePurchaseOrderCreate, queuePurchaseOrderReceive } from "../lib/repo/purchaseOrders";
import { listSuppliers, saveSupplier, archiveSupplier } from "../lib/repo/suppliers";
import { createStockTake, deleteStockTake, listStockTakes, postStockTake, readStockTake, saveStockTakeCounts, type StockTakeSnapshot } from "../lib/repo/stockTakes";
import { useInventory, usePurchaseOrders, type InventoryRow, type LocationStockMap } from "../hooks/useInventory";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { formatMoney, formatDate } from "../lib/money";
import type { AdjustmentReasonCode, InventoryLocation, PurchaseOrder, PurchaseOrderItem, PurchaseOrderStatus, StockAdjustment } from "../lib/types";
import { Modal } from "../components/Modal";

/* Inline SVG icons (lucide-react is not installed in this project) */
const ic = "currentColor";
function Boxes({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m7.5 4.27 9 5.15" /><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" /></svg>; }
function AlertTriangle({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><path d="M12 9v4" /><path d="M12 17h.01" /></svg>; }
function PackageX({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 8-9-5-9 5 9 5 9-5Z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /><path d="m17 20-5-5-5 5" /></svg>; }
function TrendingDown({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 17 14 9l-4 4-8-8" /><path d="M16 17h6v-6" /></svg>; }
function ArrowLeftRight({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" /></svg>; }
function ClipboardList({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="8" height="4" x="8" y="2" rx="1" ry="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4" /><path d="M12 16h4" /><path d="M8 11h.01" /><path d="M8 16h.01" /></svg>; }
function Truck({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" /><path d="M15 18H9" /><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14" /><circle cx="17" cy="18" r="2" /><circle cx="7" cy="18" r="2" /></svg>; }
function MapPin({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" /></svg>; }
function ChevronDown({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>; }
function Plus({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14" /><path d="M12 5v14" /></svg>; }
function Search({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>; }
function X({ className = "" }: { className?: string }) { return <svg className={className} viewBox="0 0 24 24" fill="none" stroke={ic} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>; }
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { ListPageSkeleton } from "../components/Skeleton";
import type { Toasts } from "../hooks/useToasts";

type SubTab = "overview" | "all" | "lowstock" | "movements" | "transfers" | "orders" | "stocktake" | "suppliers" | "locations";

const SUB_TABS: { id: SubTab; label: string; icon: React.ReactNode }[] = [
  { id: "overview", label: "Overview", icon: <Boxes className="h-4 w-4" /> },
  { id: "all", label: "All Inventory", icon: <ClipboardList className="h-4 w-4" /> },
  { id: "lowstock", label: "Low Stock", icon: <AlertTriangle className="h-4 w-4" /> },
  { id: "movements", label: "Movements", icon: <ArrowLeftRight className="h-4 w-4" /> },
  { id: "transfers", label: "Transfers", icon: <ArrowLeftRight className="h-4 w-4" /> },
  { id: "orders", label: "Purchase Orders", icon: <ClipboardList className="h-4 w-4" /> },
  { id: "stocktake", label: "Stock Take", icon: <ClipboardList className="h-4 w-4" /> },
  { id: "suppliers", label: "Suppliers", icon: <Truck className="h-4 w-4" /> },
  { id: "locations", label: "Locations", icon: <MapPin className="h-4 w-4" /> },
];

const REASON_LABELS: Record<AdjustmentReasonCode, string> = {
  restock: "Restock", damaged: "Damaged", theft: "Theft", spoilage: "Spoilage",
  count_correction: "Count Correction", transfer_in: "Transfer In", transfer_out: "Transfer Out",
  return: "Customer Return", promotion: "Promotion", other: "Other",
};

const STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Draft", sent: "Sent", partially_received: "Partially Received",
  received: "Received", cancelled: "Cancelled",
};

const STATUS_CLASSES: Record<PurchaseOrderStatus, string> = {
  draft: "bg-ink-100 text-ink-600",
  sent: "bg-blue-100 text-blue-700",
  partially_received: "bg-amber-100 text-amber-700",
  received: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-rose-100 text-rose-700",
};

export function InventoryView({ toasts }: { toasts: Toasts }) {
  const [sub, setSub] = useState<SubTab>("overview");
  const { locationId } = useActiveLocation();
  const inv = useInventory(locationId);
  const pos = usePurchaseOrders();
  const [suppliers, setSuppliers] = useState<LocalSupplier[]>([]);

  const reloadSuppliers = useCallback(async () => {
    const storeId = getActiveStoreId();
    if (!storeId) { setSuppliers([]); return; }
    try {
      setSuppliers(await listSuppliers(storeId));
    } catch {
      setSuppliers([]);
    }
  }, []);

  useEffect(() => {
    void reloadSuppliers();
  }, [reloadSuppliers]);

  if (inv.loading && sub !== "orders") return <ListPageSkeleton rows={8} cols={5} />;

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar gap-2">
        <div>
          <p className="eyebrow">Stock · Control</p>
          <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900">Inventory</h2>
        </div>
        <div className="ml-auto flex items-center gap-1 overflow-x-auto rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
          {SUB_TABS.map((t) => (
            <button key={t.id} onClick={() => setSub(t.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${sub === t.id ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {sub === "overview" && <Overview products={inv.products} />}
        {sub === "all" && <AllInventory products={inv.products} toasts={toasts} locations={inv.locations} stockLevels={inv.stockLevels} onReload={inv.reload} />}
        {sub === "lowstock" && <LowStock products={inv.products} toasts={toasts} locations={inv.locations} onReload={inv.reload} />}
        {sub === "movements" && <Movements adjustments={inv.adjustments} products={inv.products} />}
        {sub === "transfers" && <Transfers products={inv.products} locations={inv.locations} stockLevels={inv.stockLevels} toasts={toasts} onReload={inv.reload} />}
        {sub === "orders" && <PurchaseOrders toasts={toasts} poHook={pos} invProducts={inv.products} locations={inv.locations} suppliers={suppliers} onInvReload={inv.reload} />}
        {sub === "stocktake" && <StockTake locations={inv.locations} toasts={toasts} onReload={inv.reload} />}
        {sub === "suppliers" && <Suppliers toasts={toasts} suppliers={suppliers} onReload={reloadSuppliers} />}
        {sub === "locations" && <Locations locations={inv.locations} toasts={toasts} onReload={inv.reload} />}
      </div>
    </div>
  );
}

const STOCK_STATUS_LABELS: Record<InventoryRow["stock_status"], string> = {
  out: "Out of stock",
  low: "Low stock",
  ok: "Healthy",
  overstock: "Overstock",
};

/* ---------- Overview ---------- */

function Overview({ products }: { products: InventoryRow[] }) {
  const [statusFilter, setStatusFilter] = useState<InventoryRow["stock_status"] | null>(null);

  const stats = useMemo(() => {
    const totalSkus = products.length;
    const totalUnits = products.reduce((s, p) => s + (p.location_qty ?? p.stock_quantity), 0);
    const totalValue = products.reduce((s, p) => s + p.total_value, 0);
    const lowCount = products.filter((p) => p.stock_status === "low").length;
    const outCount = products.filter((p) => p.stock_status === "out").length;
    const overstockCount = products.filter((p) => p.stock_status === "overstock").length;
    const healthyCount = totalSkus - outCount - lowCount - overstockCount;
    const retailValue = products.reduce((s, p) => s + Number(p.selling_incl) * (p.location_qty ?? p.stock_quantity), 0);
    const potentialProfit = retailValue - totalValue;
    return { totalSkus, totalUnits, totalValue, lowCount, outCount, overstockCount, healthyCount, retailValue, potentialProfit };
  }, [products]);

  const topValue = useMemo(() => [...products].sort((a, b) => b.total_value - a.total_value).slice(0, 8), [products]);

  const filtered = useMemo(() => {
    if (!statusFilter) return [];
    return products.filter((p) => p.stock_status === statusFilter);
  }, [products, statusFilter]);

  return (
    <div className="p-3 sm:p-4 sm:p-6">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <StatCard label="Total SKUs" value={String(stats.totalSkus)} sub="Active products" />
        <StatCard label="Units in stock" value={stats.totalUnits.toLocaleString()} sub="Across all locations" />
        <StatCard label="Inventory value (cost)" value={formatMoney(stats.totalValue)} sub="At cost price" />
        <StatCard label="Retail value" value={formatMoney(stats.retailValue)} sub={`Potential profit ${formatMoney(stats.potentialProfit)}`} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <AlertCard label="Out of stock" count={stats.outCount} icon={<PackageX className="h-4 w-4" />} tone="rose" active={statusFilter === "out"} onClick={() => setStatusFilter(statusFilter === "out" ? null : "out")} />
        <AlertCard label="Low stock" count={stats.lowCount} icon={<AlertTriangle className="h-4 w-4" />} tone="amber" active={statusFilter === "low"} onClick={() => setStatusFilter(statusFilter === "low" ? null : "low")} />
        <AlertCard label="Overstock" count={stats.overstockCount} icon={<TrendingDown className="h-4 w-4" />} tone="blue" active={statusFilter === "overstock"} onClick={() => setStatusFilter(statusFilter === "overstock" ? null : "overstock")} />
        <AlertCard label="Healthy" count={stats.healthyCount} icon={<Boxes className="h-4 w-4" />} tone="emerald" active={statusFilter === "ok"} onClick={() => setStatusFilter(statusFilter === "ok" ? null : "ok")} />
      </div>

      {statusFilter && (
        <div className="mt-4 card overflow-hidden">
          <div className="flex items-center justify-between border-b border-ink-200 px-4 py-2.5">
            <h3 className="text-sm font-semibold text-ink-900">{STOCK_STATUS_LABELS[statusFilter]} ({filtered.length})</h3>
            <button className="btn-ghost text-xs" onClick={() => setStatusFilter(null)}>Clear</button>
          </div>
          {filtered.length === 0 ? (
            <div className="p-4"><EmptyState title="No items in this category" /></div>
          ) : (
            <>
              <table className="hidden w-full text-sm md:table">
                <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
                  <tr className="border-b border-ink-200">
                    <th className="px-4 py-2 font-medium">Product</th><th className="px-4 py-2 font-medium">PLU</th>
                    <th className="px-4 py-2 text-right font-medium">On hand</th><th className="px-4 py-2 text-right font-medium">Reorder pt.</th>
                    <th className="px-4 py-2 text-right font-medium">Min</th><th className="px-4 py-2 text-right font-medium">Max</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {filtered.map((p) => (
                    <tr key={p.id} className="hover:bg-ink-50">
                      <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                      <td className="px-4 py-2.5 text-ink-600">{p.plu}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-ink-700">{(p.location_qty ?? p.stock_quantity).toFixed(0)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-500">{p.reorder_point.toFixed(0)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-500">{p.min_stock.toFixed(0)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-500">{p.max_stock.toFixed(0)}</td>
                      <td className="px-4 py-2.5"><StockBadge status={p.stock_status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="divide-y divide-ink-100 md:hidden">
                {filtered.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">{p.name}</p>
                      <p className="text-xs text-ink-400">PLU {p.plu} · {(p.location_qty ?? p.stock_quantity).toFixed(0)} on hand</p>
                    </div>
                    <StockBadge status={p.stock_status} />
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <div className="mt-4 card p-3 sm:p-4">
        <h3 className="mb-3 text-sm font-semibold text-ink-900">Top inventory by value</h3>
        {topValue.length === 0 ? <EmptyState title="No inventory data yet" /> : (
          <div className="space-y-2">
            {topValue.map((p) => {
              const qty = p.location_qty ?? p.stock_quantity;
              const pct = stats.totalValue > 0 ? Math.min(100, (p.total_value / stats.totalValue) * 100) : 0;
              return (
                <div key={p.id} className="flex items-center gap-3">
                  <span className="w-32 truncate text-sm text-ink-800 sm:w-40">{p.name}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-100">
                    <div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-16 text-right text-sm font-semibold text-ink-900 sm:w-24">{formatMoney(p.total_value)}</span>
                  <span className="hidden w-14 text-right text-xs text-ink-400 sm:inline">{qty.toFixed(0)}u</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return <div className="card p-3 sm:p-4"><p className="text-xs font-medium text-ink-500">{label}</p><p className="mt-1 text-xl font-bold text-ink-900 sm:text-2xl">{value}</p><p className="mt-0.5 text-xs text-ink-400">{sub}</p></div>;
}

function AlertCard({ label, count, icon, tone, active, onClick }: { label: string; count: number; icon: React.ReactNode; tone: "rose" | "amber" | "blue" | "emerald"; active?: boolean; onClick?: () => void }) {
  const tones = {
    rose: "bg-rose-50 text-rose-700 border-rose-200",
    amber: "bg-amber-50 text-amber-700 border-amber-200",
    blue: "bg-blue-50 text-blue-700 border-blue-200",
    emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
  };
  const activeRing = {
    rose: "ring-2 ring-rose-400",
    amber: "ring-2 ring-amber-400",
    blue: "ring-2 ring-blue-400",
    emerald: "ring-2 ring-emerald-400",
  };
  return (
    <button type="button" onClick={onClick} className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition hover:brightness-95 ${tones[tone]} ${active ? activeRing[tone] : ""}`}>
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/60">{icon}</div>
      <div><p className="text-lg font-bold leading-none">{count}</p><p className="mt-1 text-xs font-medium">{label}</p></div>
    </button>
  );
}

/* ---------- All Inventory ---------- */

type SortKey = "name" | "plu" | "qty" | "value" | "status" | "cost" | "selling";
type EditField = "plu" | "qty" | "reorder_point" | "min_stock" | "max_stock" | "cost_price" | "selling_incl";

function EditableCell({ value, onCommit, align = "right", mono = false, prefix = "", width = "w-20" }: { value: string | number; onCommit: (v: string) => void; align?: "left" | "right"; mono?: boolean; prefix?: string; width?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { if (!editing) setDraft(String(value)); }, [value, editing]);
  const commit = () => {
    setEditing(false);
    if (String(value) !== draft) onCommit(draft);
  };
  if (editing) {
    return (
      <input
        autoFocus
        className={`input ${width} px-2 py-1 text-xs ${align === "right" ? "text-right" : "text-left"} ${mono ? "font-mono" : ""}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setEditing(false); setDraft(String(value)); } }}
      />
    );
  }
  return (
    <button
      onClick={() => setEditing(true)}
      className={`block w-full truncate rounded px-2 py-1 text-xs ${align === "right" ? "text-right" : "text-left"} ${mono ? "font-mono" : ""} text-ink-700 hover:bg-brand-50 hover:ring-1 hover:ring-brand-200`}
      title="Click to edit"
    >
      {prefix}{typeof value === "number" ? value : value}
    </button>
  );
}

function AllInventory({ products, toasts, locations, stockLevels, onReload }: { products: InventoryRow[]; toasts: Toasts; locations: InventoryLocation[]; stockLevels: LocationStockMap; onReload: () => void }) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<InventoryRow["stock_status"] | "all">("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [adjusting, setAdjusting] = useState<InventoryRow | null>(null);
  const [localEdits, setLocalEdits] = useState<Record<string, Partial<Record<EditField, string>>>>({});

  const getEdit = useCallback((p: InventoryRow, field: EditField): string => {
    const ed = localEdits[p.id]?.[field];
    if (ed !== undefined) return ed;
    if (field === "qty") return String(p.location_qty ?? p.stock_quantity);
    return String(p[field]);
  }, [localEdits]);

  const saveField = async (p: InventoryRow, field: EditField, raw: string) => {
    const num = Number(raw);
    if (field !== "plu" && (isNaN(num) || num < 0)) { toasts.error("Enter a valid number"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }

    setLocalEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], [field]: raw } }));
    try {
      if (field === "qty") {
        // Quantity is a ledger movement, so the same number lands on every
        // device instead of overwriting the column with a stale absolute value.
        const locId = locations[0]?.id ?? null;
        const current = locId
          ? (stockLevels.get(p.id)?.get(locId) ?? 0)
          : Number(p.stock_quantity);
        await adjustStock(storeId, {
          productId: p.id,
          locationId: locId,
          delta: num - current,
          reason: "count_correction",
          notes: "Inline edit",
        });
      } else {
        await queueProductSave(
          storeId,
          field === "plu" ? { id: p.id, plu: raw.trim() } : { id: p.id, [field]: num } as never,
        );
      }
      toasts.success("Updated");
      onReload();
    } catch (err) {
      setLocalEdits((prev) => { const c = { ...prev }; delete c[p.id]?.[field]; return c; });
      toasts.error(err instanceof Error ? err.message : "Could not update");
    }
  };

  const filtered = useMemo(() => {
    let list = products;
    if (statusFilter !== "all") list = list.filter((p) => p.stock_status === statusFilter);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) || p.plu.toLowerCase().includes(q));
    const dir = sortDir === "asc" ? 1 : -1;
    list = [...list].sort((a, b) => {
      const aQty = Number(getEdit(a, "qty"));
      const bQty = Number(getEdit(b, "qty"));
      const aCost = Number(getEdit(a, "cost_price"));
      const bCost = Number(getEdit(b, "cost_price"));
      switch (sortKey) {
        case "name": return a.name.localeCompare(b.name) * dir;
        case "plu": return getEdit(a, "plu").localeCompare(getEdit(b, "plu")) * dir;
        case "qty": return (aQty - bQty) * dir;
        case "value": return (aQty * aCost - bQty * bCost) * dir;
        case "cost": return (aCost - bCost) * dir;
        case "selling": return (Number(getEdit(a, "selling_incl")) - Number(getEdit(b, "selling_incl"))) * dir;
        case "status": return a.stock_status.localeCompare(b.stock_status) * dir;
      }
    });
    return list;
  }, [products, statusFilter, query, sortKey, sortDir, getEdit]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("asc"); }
  };

  const sortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ChevronDown className="h-3 w-3 rotate-[-90deg] text-ink-300" />;
    return <ChevronDown className={`h-3 w-3 text-ink-700 ${sortDir === "asc" ? "rotate-[-90deg]" : "rotate-90"}`} />;
  };

  const locName = useCallback((id: string) => locations.find((l) => l.id === id)?.name ?? "Unknown", [locations]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-ink-200 bg-white px-4 py-2.5">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input className="input pl-9" placeholder="Search by name or PLU…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-ink-100 p-1">
          {(["all", "out", "low", "ok", "overstock"] as const).map((v) => (
            <button key={v} onClick={() => setStatusFilter(v)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${statusFilter === v ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-700"}`}>
              {v === "all" ? "All" : v === "ok" ? "In stock" : v}
            </button>
          ))}
        </div>
        <span className="text-xs text-ink-400">{filtered.length} items · click any cell to edit</span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="No items match" description="Try a different search or filter." />
      ) : (
        <div className="flex-1 overflow-y-auto">
          <table className="hidden w-full text-sm md:table">
            <thead className="sticky top-0 z-10 bg-white text-left text-xs text-ink-500">
              <tr className="border-b border-ink-200">
                <th className="cursor-pointer px-4 py-2 font-medium hover:text-ink-700" onClick={() => toggleSort("name")}><span className="inline-flex items-center gap-1">Product {sortIcon("name")}</span></th>
                <th className="cursor-pointer px-4 py-2 font-medium hover:text-ink-700" onClick={() => toggleSort("plu")}><span className="inline-flex items-center gap-1">PLU {sortIcon("plu")}</span></th>
                <th className="cursor-pointer px-4 py-2 text-right font-medium hover:text-ink-700" onClick={() => toggleSort("qty")}><span className="inline-flex items-center gap-1">On hand {sortIcon("qty")}</span></th>
                <th className="px-4 py-2 text-right font-medium">Reorder pt.</th>
                <th className="px-4 py-2 text-right font-medium">Min</th>
                <th className="px-4 py-2 text-right font-medium">Max</th>
                <th className="cursor-pointer px-4 py-2 text-right font-medium hover:text-ink-700" onClick={() => toggleSort("cost")}><span className="inline-flex items-center gap-1">Cost {sortIcon("cost")}</span></th>
                <th className="cursor-pointer px-4 py-2 text-right font-medium hover:text-ink-700" onClick={() => toggleSort("selling")}><span className="inline-flex items-center gap-1">Price {sortIcon("selling")}</span></th>
                <th className="cursor-pointer px-4 py-2 text-right font-medium hover:text-ink-700" onClick={() => toggleSort("value")}><span className="inline-flex items-center gap-1">Stock value {sortIcon("value")}</span></th>
                <th className="px-4 py-2 font-medium">Locations</th>
                <th className="cursor-pointer px-4 py-2 font-medium hover:text-ink-700" onClick={() => toggleSort("status")}><span className="inline-flex items-center gap-1">Status {sortIcon("status")}</span></th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {filtered.map((p) => {
                const qty = Number(getEdit(p, "qty"));
                const cost = Number(getEdit(p, "cost_price"));
                const stockValue = qty * cost;
                const locMap = stockLevels.get(p.id);
                return (
                  <tr key={p.id} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "plu")} onCommit={(v) => saveField(p, "plu", v)} align="left" width="w-24" /></td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "qty")} onCommit={(v) => saveField(p, "qty", v)} mono width="w-20" /></td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "reorder_point")} onCommit={(v) => saveField(p, "reorder_point", v)} mono width="w-20" /></td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "min_stock")} onCommit={(v) => saveField(p, "min_stock", v)} mono width="w-20" /></td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "max_stock")} onCommit={(v) => saveField(p, "max_stock", v)} mono width="w-20" /></td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "cost_price")} onCommit={(v) => saveField(p, "cost_price", v)} mono width="w-24" /></td>
                    <td className="px-4 py-2.5"><EditableCell value={getEdit(p, "selling_incl")} onCommit={(v) => saveField(p, "selling_incl", v)} mono width="w-24" /></td>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(stockValue)}</td>
                    <td className="px-4 py-2.5"><LocationDropdown locMap={locMap} locName={locName} /></td>
                    <td className="px-4 py-2.5"><StockBadge status={p.stock_status} /></td>
                    <td className="px-4 py-2.5 text-right"><button className="btn-ghost text-xs" onClick={() => setAdjusting(p)}>Adjust</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {filtered.map((p) => {
              const qty = Number(getEdit(p, "qty"));
              const cost = Number(getEdit(p, "cost_price"));
              const stockValue = qty * cost;
              const locMap = stockLevels.get(p.id);
              return (
                <div key={p.id} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">{p.name}</p>
                      <p className="text-xs text-ink-400">PLU {getEdit(p, "plu")} · {qty.toFixed(0)} on hand · {formatMoney(stockValue)}</p>
                    </div>
                    <StockBadge status={p.stock_status} />
                    <button className="btn-ghost text-xs" onClick={() => setAdjusting(p)}>Adjust</button>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                    <div className="flex items-center justify-between"><span className="text-ink-400">On hand</span><EditableCell value={getEdit(p, "qty")} onCommit={(v) => saveField(p, "qty", v)} mono width="w-20" /></div>
                    <div className="flex items-center justify-between"><span className="text-ink-400">Reorder pt.</span><EditableCell value={getEdit(p, "reorder_point")} onCommit={(v) => saveField(p, "reorder_point", v)} mono width="w-20" /></div>
                    <div className="flex items-center justify-between"><span className="text-ink-400">Min</span><EditableCell value={getEdit(p, "min_stock")} onCommit={(v) => saveField(p, "min_stock", v)} mono width="w-20" /></div>
                    <div className="flex items-center justify-between"><span className="text-ink-400">Max</span><EditableCell value={getEdit(p, "max_stock")} onCommit={(v) => saveField(p, "max_stock", v)} mono width="w-20" /></div>
                    <div className="flex items-center justify-between"><span className="text-ink-400">Cost</span><EditableCell value={getEdit(p, "cost_price")} onCommit={(v) => saveField(p, "cost_price", v)} mono width="w-24" /></div>
                    <div className="flex items-center justify-between"><span className="text-ink-400">Price</span><EditableCell value={getEdit(p, "selling_incl")} onCommit={(v) => saveField(p, "selling_incl", v)} mono width="w-24" /></div>
                  </div>
                  {locMap && locMap.size > 0 && (
                    <div className="mt-1.5"><LocationDropdown locMap={locMap} locName={locName} /></div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {adjusting && <AdjustModal product={adjusting} locations={locations} onClose={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); onReload(); }} toasts={toasts} />}
    </div>
  );
}

/* ---------- Low Stock ---------- */

function LowStock({ products, toasts, locations, onReload }: { products: InventoryRow[]; toasts: Toasts; locations: InventoryLocation[]; onReload: () => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "low" | "out">("all");
  const [adjusting, setAdjusting] = useState<InventoryRow | null>(null);

  const filtered = useMemo(() => {
    let list = products;
    if (filter === "out") list = list.filter((p) => p.stock_status === "out");
    else if (filter === "low") list = list.filter((p) => p.stock_status === "low" || p.stock_status === "out");
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) || p.plu.toLowerCase().includes(q));
    return list;
  }, [products, filter, query]);

  const suggestedQty = (p: InventoryRow) => {
    const qty = p.location_qty ?? p.stock_quantity;
    const max = Number(p.max_stock) || 0;
    if (max > 0) return Math.max(0, max - qty);
    const reorder = Number(p.reorder_point) || 10;
    return Math.max(0, Math.ceil(reorder * 2 - qty));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-ink-200 bg-white px-4 py-2.5">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input className="input pl-9" placeholder="Search products…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-ink-100 p-1">
          {[["all", "All"], ["low", "Low"], ["out", "Out"]].map(([v, l]) => (
            <button key={v} onClick={() => setFilter(v as "all" | "low" | "out")}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${filter === v ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-700"}`}>{l}</button>
          ))}
        </div>
        <span className="text-xs text-ink-400">{filtered.length} items</span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="No items match" description="All products are well-stocked." />
      ) : (
        <div className="flex-1 overflow-y-auto">
          <table className="hidden w-full text-sm md:table">
            <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2 font-medium">Product</th><th className="px-4 py-2 font-medium">PLU</th>
                <th className="px-4 py-2 text-right font-medium">On hand</th><th className="px-4 py-2 text-right font-medium">Reorder pt.</th>
                <th className="px-4 py-2 text-right font-medium">Min</th><th className="px-4 py-2 text-right font-medium">Max</th>
                <th className="px-4 py-2 text-right font-medium">Suggest order</th><th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                  <td className="px-4 py-2.5 text-ink-600">{p.plu}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-ink-700">{(p.location_qty ?? p.stock_quantity).toFixed(0)}</td>
                  <td className="px-4 py-2.5 text-right text-ink-500">{p.reorder_point.toFixed(0)}</td>
                  <td className="px-4 py-2.5 text-right text-ink-500">{p.min_stock.toFixed(0)}</td>
                  <td className="px-4 py-2.5 text-right text-ink-500">{p.max_stock.toFixed(0)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-brand-700">{suggestedQty(p) > 0 ? suggestedQty(p).toFixed(0) : "—"}</td>
                  <td className="px-4 py-2.5"><StockBadge status={p.stock_status} /></td>
                  <td className="px-4 py-2.5 text-right"><button className="btn-ghost text-xs" onClick={() => setAdjusting(p)}>Adjust</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {filtered.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{p.name}</p>
                  <p className="text-xs text-ink-400">PLU {p.plu} · {(p.location_qty ?? p.stock_quantity).toFixed(0)} on hand · suggest {suggestedQty(p) > 0 ? suggestedQty(p).toFixed(0) : "—"}</p>
                </div>
                <StockBadge status={p.stock_status} />
                <button className="btn-ghost text-xs" onClick={() => setAdjusting(p)}>Adjust</button>
              </div>
            ))}
          </div>
        </div>
      )}
      {adjusting && <AdjustModal product={adjusting} locations={locations} onClose={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); onReload(); }} toasts={toasts} />}
    </div>
  );
}

function StockBadge({ status }: { status: InventoryRow["stock_status"] }) {
  const map = {
    out: "bg-rose-100 text-rose-700", low: "bg-amber-100 text-amber-700",
    ok: "bg-emerald-100 text-emerald-700", overstock: "bg-blue-100 text-blue-700",
  };
  const labels = { out: "Out of stock", low: "Low stock", ok: "In stock", overstock: "Overstock" };
  return <span className={`chip ${map[status]}`}>{labels[status]}</span>;
}

/* ---------- Movements ---------- */

function Movements({ adjustments, products }: { adjustments: StockAdjustment[]; products: InventoryRow[] }) {
  const nameMap = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  if (adjustments.length === 0) return <EmptyState title="No stock movements yet" description="Stock adjustments and transfers will appear here." icon={<ArrowLeftRight className="h-6 w-6" />} />;
  return (
    <div className="overflow-y-auto">
      <table className="hidden w-full text-sm md:table">
        <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
          <tr className="border-b border-ink-200">
            <th className="px-4 py-2 font-medium">Product</th><th className="px-4 py-2 font-medium">Reason</th>
            <th className="px-4 py-2 text-right font-medium">Change</th><th className="px-4 py-2 text-right font-medium">Resulting</th>
            <th className="px-4 py-2 font-medium">Notes</th><th className="px-4 py-2 font-medium">Date</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {adjustments.map((a) => (
            <tr key={a.id} className="hover:bg-ink-50">
              <td className="px-4 py-2.5 font-medium text-ink-900">{nameMap.get(a.product_id) ?? "Unknown"}</td>
              <td className="px-4 py-2.5"><span className="chip bg-ink-100 text-ink-600">{REASON_LABELS[a.reason_code] ?? a.reason_code}</span></td>
              <td className={`px-4 py-2.5 text-right font-mono font-semibold ${a.quantity_change >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{a.quantity_change >= 0 ? "+" : ""}{a.quantity_change}</td>
              <td className="px-4 py-2.5 text-right font-mono text-ink-700">{a.resulting_quantity ?? "—"}</td>
              <td className="px-4 py-2.5 text-ink-500">{a.notes ?? "—"}</td>
              <td className="px-4 py-2.5 text-xs text-ink-400 whitespace-nowrap">{formatDate(a.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="divide-y divide-ink-100 md:hidden">
        {adjustments.map((a) => (
          <div key={a.id} className="px-4 py-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-ink-900">{nameMap.get(a.product_id) ?? "Unknown"}</p>
              <span className={`font-mono text-sm font-semibold ${a.quantity_change >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{a.quantity_change >= 0 ? "+" : ""}{a.quantity_change}</span>
            </div>
            <p className="text-xs text-ink-400">{REASON_LABELS[a.reason_code] ?? a.reason_code} · {formatDate(a.created_at)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- Adjust Modal ---------- */

function AdjustModal({ product, locations, onClose, onSaved, toasts }: { product: InventoryRow; locations: InventoryLocation[]; onClose: () => void; onSaved: () => void; toasts: Toasts }) {
  const [change, setChange] = useState("");
  const [reason, setReason] = useState<AdjustmentReasonCode>("restock");
  const [locationId, setLocationId] = useState<string>(locations[0]?.id ?? "");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    const qty = Number(change);
    if (!qty || qty === 0) { toasts.error("Enter a quantity to add or remove"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }

    setSaving(true);
    try {
      await adjustStock(storeId, {
        productId: product.id,
        locationId: locationId || null,
        delta: qty,
        reason,
        notes: notes.trim() || null,
      });
      setSaving(false);
      toasts.success("Stock adjusted");
      onSaved();
    } catch (err) {
      setSaving(false);
      toasts.error(err instanceof Error ? err.message : "Could not adjust stock");
    }
  };

  return (
    <Modal open onClose={onClose} title="Adjust stock" size="md">
      <div className="space-y-3">
        <div className="rounded-lg bg-ink-50 p-3">
          <p className="text-sm font-semibold text-ink-900">{product.name}</p>
          <p className="text-xs text-ink-500">Current stock: {(product.location_qty ?? product.stock_quantity).toFixed(0)} units</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><span className="label">Quantity change *</span>
            <input className="input" type="number" value={change} onChange={(e) => setChange(e.target.value)} placeholder="e.g. 10 or -5" />
            <p className="mt-1 text-xs text-ink-400">Positive to add, negative to remove</p>
          </div>
          <div><span className="label">Reason *</span>
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value as AdjustmentReasonCode)}>
              {Object.entries(REASON_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
        {locations.length > 0 && (
          <div><span className="label">Location</span>
            <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        )}
        <div><span className="label">Notes</span><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional reference or detail" /></div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}Save adjustment</button>
      </div>
    </Modal>
  );
}

/* ---------- Transfers ---------- */

function LocationDropdown({ locMap, locName }: { locMap: Map<string, number> | undefined; locName: (id: string) => string }) {
  const [open, setOpen] = useState(false);
  const entries = locMap ? [...locMap.entries()] : [];
  if (entries.length === 0) return <span className="text-ink-400">—</span>;
  return (
    <div className="relative inline-block">
      <button type="button" className="inline-flex items-center gap-1 rounded-md border border-ink-200 px-2 py-1 text-xs text-ink-600 hover:bg-ink-50" onClick={() => setOpen((v) => !v)}>
        <MapPin className="h-3.5 w-3.5 text-ink-400" />
        {entries.length} location{entries.length === 1 ? "" : "s"}
        <ChevronDown className="h-3.5 w-3.5 text-ink-400" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-1 w-44 rounded-md border border-ink-200 bg-white py-1 shadow-lg">
            {entries.map(([locId, qty]) => (
              <div key={locId} className="flex items-center justify-between px-3 py-1.5 text-xs">
                <span className="truncate text-ink-600">{locName(locId)}</span>
                <span className="ml-2 font-mono font-medium text-ink-900">{qty.toFixed(0)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Transfers({ products, locations, stockLevels, toasts, onReload }: { products: InventoryRow[]; locations: InventoryLocation[]; stockLevels: LocationStockMap; toasts: Toasts; onReload: () => void }) {
  const [transferring, setTransferring] = useState(false);

  const transferAdjustments = useMemo(() => {
    return products
      .map((p) => {
        const qty = p.location_qty ?? p.stock_quantity;
        return { ...p, currentQty: qty };
      })
      .filter((p) => p.currentQty > 0);
  }, [products]);

  const locName = useCallback((id: string) => locations.find((l) => l.id === id)?.name ?? "Unknown", [locations]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-shrink-0 items-center gap-2 border-b border-ink-200 bg-white px-4 py-2.5">
        <span className="text-xs text-ink-400">Move stock between locations</span>
        <button className="btn-primary ml-auto" onClick={() => setTransferring(true)} disabled={locations.length < 2}>
          <ArrowLeftRight className="h-4 w-4" />New transfer
        </button>
      </div>
      {locations.length < 2 ? (
        <EmptyState title="Need at least 2 locations" description="Add another storage location in the Locations tab before you can transfer stock." icon={<ArrowLeftRight className="h-6 w-6" />} />
      ) : transferAdjustments.length === 0 ? (
        <EmptyState title="No stock to transfer" description="Products with units on hand will appear here." icon={<Boxes className="h-6 w-6" />} />
      ) : (
        <div className="flex-1 overflow-y-auto">
          <table className="hidden w-full text-sm md:table">
            <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2 font-medium">Product</th><th className="px-4 py-2 font-medium">PLU</th>
                <th className="px-4 py-2 text-right font-medium">On hand</th><th className="px-4 py-2 font-medium">Locations</th>
                <th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {transferAdjustments.map((p) => {
                const locMap = stockLevels.get(p.id);
                return (
                  <tr key={p.id} className="hover:bg-ink-50">
                    <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                    <td className="px-4 py-2.5 text-ink-600">{p.plu}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-ink-700">{p.currentQty.toFixed(0)}</td>
                    <td className="px-4 py-2.5"><LocationDropdown locMap={locMap} locName={locName} /></td>
                    <td className="px-4 py-2.5"><StockBadge status={p.stock_status} /></td>
                    <td className="px-4 py-2.5 text-right"><button className="btn-ghost text-xs" onClick={() => setTransferring(true)}>Transfer</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {transferAdjustments.map((p) => {
              const locMap = stockLevels.get(p.id);
              return (
                <div key={p.id} className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-900">{p.name}</p>
                      <p className="text-xs text-ink-400">PLU {p.plu} · {p.currentQty.toFixed(0)} on hand</p>
                    </div>
                    <StockBadge status={p.stock_status} />
                    <button className="btn-ghost text-xs" onClick={() => setTransferring(true)}>Transfer</button>
                  </div>
                  {locMap && locMap.size > 0 && (
                    <div className="mt-1.5"><LocationDropdown locMap={locMap} locName={locName} /></div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {transferring && <TransferModal products={transferAdjustments} locations={locations} stockLevels={stockLevels} toasts={toasts} onClose={() => setTransferring(false)} onSaved={() => { setTransferring(false); onReload(); }} />}
    </div>
  );
}

function TransferModal({ products, locations, stockLevels, toasts, onClose, onSaved }: { products: (InventoryRow & { currentQty: number })[]; locations: InventoryLocation[]; stockLevels: LocationStockMap; toasts: Toasts; onClose: () => void; onSaved: () => void }) {
  const [productId, setProductId] = useState("");
  const [fromLocId, setFromLocId] = useState("");
  const [toLocId, setToLocId] = useState("");
  const [qty, setQty] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const selectedProduct = products.find((p) => p.id === productId);
  const availableQty = selectedProduct?.currentQty ?? 0;
  const selectedLocMap = selectedProduct ? stockLevels.get(selectedProduct.id) : undefined;

  const submit = async () => {
    if (!productId) { toasts.error("Select a product"); return; }
    if (!fromLocId || !toLocId) { toasts.error("Select source and destination locations"); return; }
    if (fromLocId === toLocId) { toasts.error("Source and destination must be different"); return; }
    const n = Number(qty);
    if (!n || n <= 0) { toasts.error("Enter a quantity greater than zero"); return; }
    if (n > availableQty) { toasts.error("Quantity exceeds available stock"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);

    const fromLoc = locations.find((l) => l.id === fromLocId);
    const toLoc = locations.find((l) => l.id === toLocId);
    const noteText = notes.trim() || `Transfer from ${fromLoc?.name ?? "?"} to ${toLoc?.name ?? "?"}`;
    const reference = `TRANSFER-${Date.now().toString().slice(-6)}`;

    try {
      // Two ledger movements keep both locations correct and syncable.
      await adjustStock(storeId, { productId, locationId: fromLocId, delta: -n, reason: "transfer_out", notes: noteText, reference });
      await adjustStock(storeId, { productId, locationId: toLocId, delta: n, reason: "transfer_in", notes: noteText, reference });
      setSaving(false);
      toasts.success(`Transferred ${n} units to ${toLoc?.name ?? "destination"}`);
      onSaved();
    } catch (err) {
      setSaving(false);
      toasts.error(err instanceof Error ? err.message : "Could not transfer stock");
    }
  };

  return (
    <Modal open onClose={onClose} title="Transfer stock" size="md">
      <div className="space-y-3">
        <div><span className="label">Product *</span>
          <select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">Select product…</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.currentQty.toFixed(0)} on hand)</option>)}
          </select>
          {selectedLocMap && selectedLocMap.size > 0 && (
            <div className="mt-1.5"><LocationDropdown locMap={selectedLocMap} locName={(id) => locations.find((l) => l.id === id)?.name ?? "?"} /></div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><span className="label">From *</span>
            <select className="input" value={fromLocId} onChange={(e) => setFromLocId(e.target.value)}>
              <option value="">Source…</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
          <div><span className="label">To *</span>
            <select className="input" value={toLocId} onChange={(e) => setToLocId(e.target.value)}>
              <option value="">Destination…</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        </div>
        <div><span className="label">Quantity *</span>
          <input className="input" type="number" min={1} max={availableQty} value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Units to transfer" />
          {selectedProduct && <p className="mt-1 text-xs text-ink-400">Available: {availableQty.toFixed(0)} units</p>}
        </div>
        <div><span className="label">Notes</span><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" /></div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}Transfer stock</button>
      </div>
    </Modal>
  );
}

/* ---------- Stock take ---------- */

function StockTake({ locations, toasts, onReload }: { locations: InventoryLocation[]; toasts: Toasts; onReload: () => void }) {
  const storeId = getActiveStoreId();
  const [takes, setTakes] = useState<LocalStockTake[]>([]);
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<StockTakeSnapshot | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");

  const reload = useCallback(async () => {
    if (!storeId) { setTakes([]); return; }
    try {
      setTakes(await listStockTakes(storeId));
    } catch {
      setTakes([]);
    }
  }, [storeId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const open = useCallback(async (id: string) => {
    if (!storeId) return;
    const snap = await readStockTake(storeId, id);
    setSnapshot(snap);
    setCounts(snap
      ? Object.fromEntries(snap.lines.map((line) => [line.id, line.counted_qty === null ? "" : String(line.counted_qty)]))
      : {});
    setQuery("");
  }, [storeId]);

  const start = async () => {
    if (!storeId) { toasts.error("No active store"); return; }
    setBusy(true);
    try {
      const snap = await createStockTake(storeId, locationId || null, note);
      setSnapshot(snap);
      setCounts(Object.fromEntries(snap.lines.map((line) => [line.id, ""])));
      setNote("");
      await reload();
      toasts.success(`Stock take ${snap.take.reference} started`);
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not start the stock take");
    } finally {
      setBusy(false);
    }
  };

  const flush = async (): Promise<StockTakeSnapshot | null> => {
    if (!storeId || !snapshot) return null;
    const parsed: Record<string, number | null> = {};
    for (const line of snapshot.lines) {
      const raw = (counts[line.id] ?? "").trim();
      parsed[line.id] = raw === "" ? null : Number(raw);
    }
    const next = await saveStockTakeCounts(storeId, snapshot.take.id, parsed);
    if (next) {
      setSnapshot(next);
      setCounts(Object.fromEntries(next.lines.map((line) => [line.id, line.counted_qty === null ? "" : String(line.counted_qty)])));
    }
    return next;
  };

  const save = async () => {
    setBusy(true);
    try {
      await flush();
      toasts.success("Counts saved");
      await reload();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not save counts");
    } finally {
      setBusy(false);
    }
  };

  const post = async () => {
    if (!snapshot) return;
    const counted = snapshot.lines.filter((line) => line.counted_qty !== null).length;
    if (counted === 0) { toasts.error("Enter at least one counted quantity first"); return; }
    if (!window.confirm(`Post ${snapshot.take.reference}? This adjusts stock for every counted difference.`)) return;
    setBusy(true);
    try {
      const saved = await flush();
      if (!saved) return;
      const result = await postStockTake(storeId!, saved.take.id);
      toasts.success(`Stock take posted · ${result.adjusted} line(s) adjusted`);
      await open(saved.take.id);
      await reload();
      onReload();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not post the stock take");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!storeId || !snapshot) return;
    if (!window.confirm(`Discard ${snapshot.take.reference}? The counts will be lost.`)) return;
    setBusy(true);
    try {
      await deleteStockTake(storeId, snapshot.take.id);
      setSnapshot(null);
      await reload();
      toasts.success("Stock take discarded");
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not discard the stock take");
    } finally {
      setBusy(false);
    }
  };

  if (snapshot) {
    const open = snapshot.take.status === "open";
    const counted = snapshot.lines.filter((line) => line.counted_qty !== null);
    const varianceUnits = counted.reduce((sum, line) => sum + Math.abs(line.counted_qty! - line.system_qty), 0);
    const needle = query.trim().toLowerCase();
    const lines = needle
      ? snapshot.lines.filter((line) => line.product_name.toLowerCase().includes(needle))
      : snapshot.lines;
    const loc = locations.find((l) => l.id === snapshot.take.location_id);

    return (
      <div className="p-3 sm:p-4 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button className="btn-ghost" onClick={() => { setSnapshot(null); void reload(); }}>← Back</button>
          <div className="min-w-0">
            <p className="font-mono text-sm font-semibold text-ink-900">{snapshot.take.reference}</p>
            <p className="text-xs text-ink-400">
              {loc?.name ?? "All locations"} · started {formatDate(snapshot.take.started_at)}
            </p>
          </div>
          <span className={`chip ${open ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
            {open ? "Counting" : "Posted"}
          </span>
          <span className="ml-auto text-xs text-ink-500">
            {counted.length}/{snapshot.lines.length} counted · {varianceUnits.toFixed(2)} unit variance
          </span>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input className="input max-w-xs" placeholder="Filter products…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {open && (
            <>
              <button className="btn-outline" onClick={save} disabled={busy}>Save counts</button>
              <button className="btn-primary" onClick={post} disabled={busy || counted.length === 0}>Post variance</button>
              <button className="btn-ghost text-rose-600" onClick={remove} disabled={busy}>Discard</button>
            </>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-ink-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
              <tr>
                <th className="px-4 py-2 font-medium">Product</th>
                <th className="px-4 py-2 text-right font-medium">System</th>
                <th className="px-4 py-2 text-right font-medium">Counted</th>
                <th className="px-4 py-2 text-right font-medium">Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {lines.map((line) => {
                const raw = counts[line.id];
                const value = raw === undefined || raw.trim() === "" ? null : Number(raw);
                const variance = value === null || !Number.isFinite(value) ? 0 : value - line.system_qty;
                return (
                  <tr key={line.id} className="hover:bg-ink-50/50">
                    <td className="px-4 py-2 font-medium text-ink-900">{line.product_name}</td>
                    <td className="px-4 py-2 text-right font-mono text-ink-500">{line.system_qty}</td>
                    <td className="px-4 py-2 text-right">
                      <input
                        className="input ml-auto w-24 text-right"
                        type="number"
                        step="0.001"
                        value={raw ?? ""}
                        disabled={!open}
                        onChange={(e) => setCounts((prev) => ({ ...prev, [line.id]: e.target.value }))}
                        placeholder="—"
                      />
                    </td>
                    <td className={`px-4 py-2 text-right font-mono font-semibold ${
                      Math.abs(variance) < 0.0005 ? "text-ink-300" : variance > 0 ? "text-emerald-600" : "text-rose-600"
                    }`}>
                      {value === null || !Number.isFinite(value) ? "—" : `${variance > 0 ? "+" : ""}${variance.toFixed(2)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {lines.length === 0 && <p className="p-6 text-center text-sm text-ink-400">No products match that filter.</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-4 sm:p-6">
      <div className="mb-3 flex flex-wrap items-end gap-2 rounded-xl border border-ink-200 bg-white p-3">
        {locations.length > 0 && (
          <div>
            <span className="label">Location</span>
            <select className="input w-auto" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        )}
        <div className="min-w-[180px] flex-1">
          <span className="label">Note</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. month-end count" />
        </div>
        <button className="btn-primary" onClick={start} disabled={busy}>
          {busy ? <Spinner size={16} /> : <Plus className="h-4 w-4" />}New stock take
        </button>
      </div>

      {takes.length === 0 ? (
        <EmptyState
          title="No stock takes yet"
          description="Start a count to compare what is on the shelf with what the system says, then post the differences."
          icon={<ClipboardList className="h-6 w-6" />}
          action={<button className="btn-primary" onClick={start} disabled={busy}><Plus className="h-4 w-4" />New stock take</button>}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-ink-200 bg-white">
          <table className="hidden w-full text-sm md:table">
            <thead className="bg-ink-50 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
              <tr>
                <th className="px-4 py-2 font-medium">Reference</th>
                <th className="px-4 py-2 font-medium">Location</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Started</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {takes.map((take) => (
                <tr key={take.id} className="cursor-pointer hover:bg-ink-50" onClick={() => void open(take.id)}>
                  <td className="px-4 py-2.5 font-mono font-medium text-ink-900">{take.reference}</td>
                  <td className="px-4 py-2.5 text-ink-600">{locations.find((l) => l.id === take.location_id)?.name ?? "All locations"}</td>
                  <td className="px-4 py-2.5">
                    <span className={`chip ${take.status === "open" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
                      {take.status === "open" ? "Counting" : "Posted"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-ink-400">{formatDate(take.started_at)}</td>
                  <td className="px-4 py-2.5 text-right"><button className="btn-ghost text-xs">Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {takes.map((take) => (
              <button key={take.id} className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => void open(take.id)}>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-medium text-ink-900">{take.reference}</p>
                  <p className="text-xs text-ink-400">{formatDate(take.started_at)}</p>
                </div>
                <span className={`chip ${take.status === "open" ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"}`}>
                  {take.status === "open" ? "Counting" : "Posted"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Suppliers ---------- */

function Suppliers({ toasts, suppliers, onReload }: { toasts: Toasts; suppliers: LocalSupplier[]; onReload: () => void }) {
  const [editing, setEditing] = useState<LocalSupplier | "new" | null>(null);

  const archive = async (supplier: LocalSupplier) => {
    const storeId = getActiveStoreId();
    if (!storeId) return;
    if (!window.confirm(`Archive ${supplier.name}? Existing purchase orders keep the name.`)) return;
    try {
      await archiveSupplier(storeId, supplier.id);
      toasts.success("Supplier archived");
      onReload();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not archive the supplier");
    }
  };

  return (
    <div className="p-3 sm:p-4 sm:p-6">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink-900">Supplier directory</h3>
          <p className="text-xs text-ink-400">Used to name purchase orders and track what you owe.</p>
        </div>
        <button className="btn-primary" onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Add supplier</button>
      </div>

      {suppliers.length === 0 ? (
        <EmptyState
          title="No suppliers yet"
          description="Add the businesses you buy stock from. Purchase orders can then name a supplier and receiving posts to payables."
          icon={<Truck className="h-6 w-6" />}
          action={<button className="btn-primary" onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Add supplier</button>}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-ink-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
              <tr>
                <th className="px-4 py-2 font-medium">Supplier</th>
                <th className="hidden px-4 py-2 font-medium sm:table-cell">Contact</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {suppliers.map((supplier) => (
                <tr key={supplier.id} className="hover:bg-ink-50/50">
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink-900">{supplier.name}</p>
                    {supplier.address && <p className="text-xs text-ink-400">{supplier.address}</p>}
                  </td>
                  <td className="hidden px-4 py-3 text-xs text-ink-500 sm:table-cell">
                    {supplier.phone && <p>{supplier.phone}</p>}
                    {supplier.email && <p>{supplier.email}</p>}
                    {!supplier.phone && !supplier.email && <span className="text-ink-300">—</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button className="btn-ghost text-xs" onClick={() => setEditing(supplier)}>Edit</button>
                    <button className="btn-ghost text-xs text-rose-600" onClick={() => void archive(supplier)}>Archive</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <SupplierModal
          supplier={editing === "new" ? null : editing}
          toasts={toasts}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); onReload(); }}
        />
      )}
    </div>
  );
}

function SupplierModal({ supplier, toasts, onClose, onSaved }: { supplier: LocalSupplier | null; toasts: Toasts; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(supplier?.name ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [email, setEmail] = useState(supplier?.email ?? "");
  const [address, setAddress] = useState(supplier?.address ?? "");
  const [notes, setNotes] = useState(supplier?.notes ?? "");
  const [active, setActive] = useState(supplier?.is_active ?? true);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setBusy(true);
    try {
      await saveSupplier(storeId, {
        id: supplier?.id,
        name,
        phone,
        email,
        address,
        notes,
        isActive: active,
      });
      toasts.success(supplier ? "Supplier updated" : "Supplier added");
      onSaved();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not save the supplier");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={supplier ? `Edit ${supplier.name}` : "Add supplier"} size="sm">
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label">Name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Phone</label><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <div><label className="label">Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        </div>
        <div><label className="label">Address</label><input className="input" value={address} onChange={(e) => setAddress(e.target.value)} /></div>
        <div><label className="label">Notes</label><textarea className="input min-h-[70px]" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Payment terms, contact person…" /></div>
        {supplier && (
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" className="h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Active supplier
          </label>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? <Spinner size={16} /> : null}{supplier ? "Save changes" : "Add supplier"}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Purchase Orders ---------- */

function PurchaseOrders({ toasts, poHook, invProducts, locations, suppliers, onInvReload }: { toasts: Toasts; poHook: ReturnType<typeof usePurchaseOrders>; invProducts: InventoryRow[]; locations: InventoryLocation[]; suppliers: LocalSupplier[]; onInvReload: () => void }) {
  const { orders, items, loading, error, reload } = poHook;
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;
  if (error) return <EmptyState title="Could not load purchase orders" description={error} />;

  const activeOrder = viewing ? orders.find((o) => o.id === viewing) : null;
  const activeItems = viewing ? (items[viewing] ?? []) : [];

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-shrink-0 items-center gap-2 border-b border-ink-200 bg-white px-4 py-2.5">
        <span className="text-xs text-ink-400">{orders.length} orders</span>
        <button className="btn-primary ml-auto" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New order</button>
      </div>
      {orders.length === 0 ? (
        <EmptyState title="No purchase orders yet" description="Create a purchase order to restock from a supplier." icon={<ClipboardList className="h-6 w-6" />} action={<button className="btn-primary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New order</button>} />
      ) : (
        <div className="flex-1 overflow-y-auto">
          <table className="hidden w-full text-sm md:table">
            <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2 font-medium">PO Number</th><th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 text-right font-medium">Total</th><th className="px-4 py-2 font-medium">Items</th>
                <th className="px-4 py-2 font-medium">Created</th><th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {orders.map((o) => (
                <tr key={o.id} className="hover:bg-ink-50 cursor-pointer" onClick={() => setViewing(o.id)}>
                  <td className="px-4 py-2.5 font-mono font-medium text-ink-900">{o.po_number}</td>
                  <td className="px-4 py-2.5"><span className={`chip ${STATUS_CLASSES[o.status]}`}>{STATUS_LABELS[o.status]}</span></td>
                  <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(o.total)}</td>
                  <td className="px-4 py-2.5 text-ink-600">{(items[o.id] ?? []).length}</td>
                  <td className="px-4 py-2.5 text-xs text-ink-400">{formatDate(o.created_at)}</td>
                  <td className="px-4 py-2.5 text-right"><button className="btn-ghost text-xs">View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {orders.map((o) => (
              <button key={o.id} className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setViewing(o.id)}>
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-medium text-ink-900">{o.po_number}</p>
                  <p className="text-xs text-ink-400">{(items[o.id] ?? []).length} items · {formatDate(o.created_at)}</p>
                </div>
                <span className={`chip ${STATUS_CLASSES[o.status]}`}>{STATUS_LABELS[o.status]}</span>
                <span className="text-sm font-bold text-ink-900">{formatMoney(o.total)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {creating && <CreatePOModal products={invProducts} locations={locations} suppliers={suppliers} toasts={toasts} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
      {activeOrder && <ViewPOModal order={activeOrder} items={activeItems} products={invProducts} locations={locations} suppliers={suppliers} toasts={toasts} onClose={() => setViewing(null)} onSaved={() => { reload(); onInvReload(); }} />}
    </div>
  );
}

function CreatePOModal({ products, locations, suppliers, toasts, onClose, onSaved }: { products: InventoryRow[]; locations: InventoryLocation[]; suppliers: LocalSupplier[]; toasts: Toasts; onClose: () => void; onSaved: () => void }) {
  const [lines, setLines] = useState<{ productId: string; qty: number; cost: number }[]>([]);
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const [supplierId, setSupplierId] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const addLine = () => setLines((l) => [...l, { productId: "", qty: 1, cost: 0 }]);
  const updateLine = (i: number, patch: Partial<{ productId: string; qty: number; cost: number }>) =>
    setLines((l) => l.map((ln, idx) => idx === i ? { ...ln, ...patch } : ln));
  const removeLine = (i: number) => setLines((l) => l.filter((_, idx) => idx !== i));

  const total = lines.reduce((s, l) => s + l.qty * l.cost, 0);

  const submit = async () => {
    const valid = lines.filter((l) => l.productId && l.qty > 0);
    if (valid.length === 0) { toasts.error("Add at least one line item"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    try {
      const poNumber = `PO-${Date.now().toString().slice(-8)}-${newId().slice(0, 4).toUpperCase()}`;
      await queuePurchaseOrderCreate(storeId, {
        poNumber,
        supplierId: supplierId || null,
        locationId: locationId || null,
        notes: notes.trim() || null,
        total,
        lines: valid.map((l) => ({ productId: l.productId, quantity: l.qty, unitCost: l.cost })),
      });
      setSaving(false);
      toasts.success("Purchase order created");
      onSaved();
    } catch (err) {
      setSaving(false);
      toasts.error(err instanceof Error ? err.message : "Could not create purchase order");
    }
  };

  return (
    <Modal open onClose={onClose} title="New purchase order" size="lg">
      <div className="space-y-3">
        <div><span className="label">Supplier</span>
          <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">No supplier / cash purchase</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {locations.length > 0 && (
          <div><span className="label">Deliver to</span>
            <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        )}
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="flex items-center gap-2">
              <select className="input flex-1" value={l.productId} onChange={(e) => {
                const p = products.find((p) => p.id === e.target.value);
                updateLine(i, { productId: e.target.value, cost: p ? Number(p.cost_price) : 0 });
              }}>
                <option value="">Select product…</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input className="input w-20" type="number" min={1} value={l.qty} onChange={(e) => updateLine(i, { qty: Number(e.target.value) || 0 })} placeholder="Qty" />
              <input className="input w-24" type="number" step="0.01" value={l.cost} onChange={(e) => updateLine(i, { cost: Number(e.target.value) || 0 })} placeholder="Cost" />
              <button className="btn-ghost px-2" onClick={() => removeLine(i)}><X className="h-4 w-4" /></button>
            </div>
          ))}
          <button className="btn-outline w-full" onClick={addLine}><Plus className="h-4 w-4" />Add line</button>
        </div>
        <div><span className="label">Notes</span><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" /></div>
        <div className="flex items-center justify-between rounded-lg bg-ink-50 px-4 py-3">
          <span className="text-sm font-medium text-ink-600">Order total</span>
          <span className="text-lg font-bold text-ink-900">{formatMoney(total)}</span>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}Create order</button>
      </div>
    </Modal>
  );
}

function ViewPOModal({ order, items, products, locations, suppliers, toasts, onClose, onSaved }: { order: PurchaseOrder; items: PurchaseOrderItem[]; products: InventoryRow[]; locations: InventoryLocation[]; suppliers: LocalSupplier[]; toasts: Toasts; onClose: () => void; onSaved: () => void }) {
  const [receiving, setReceiving] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const nameMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const loc = locations.find((l) => l.id === order.location_id);
  const supplier = suppliers.find((s) => s.id === order.supplier_id);

  const allReceived = items.length > 0 && items.every((it) => (it.quantity_received + (receiving[it.id] ?? 0)) >= it.quantity_ordered);

  const doReceive = async () => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    try {
      // Local-first: updates the PO lines/header and queues one stock movement
      // per line, so receiving works with no network and syncs on reconnect.
      await queuePurchaseOrderReceive(storeId, order, items, receiving);
      setSaving(false);
      toasts.success(allReceived ? "Order fully received" : "Items received");
      onSaved();
    } catch (err) {
      setSaving(false);
      toasts.error(err instanceof Error ? err.message : "Could not receive stock");
    }
  };

  return (
    <Modal open onClose={onClose} title={`Purchase order ${order.po_number}`} size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className={`chip ${STATUS_CLASSES[order.status]}`}>{STATUS_LABELS[order.status]}</span>
          {supplier && <span className="text-xs text-ink-600">Supplier: {supplier.name}</span>}
          {loc && <span className="text-xs text-ink-500">Deliver to: {loc.name}</span>}
          <span className="ml-auto text-lg font-bold text-ink-900">{formatMoney(order.total)}</span>
        </div>
        {order.notes && <p className="rounded-lg bg-ink-50 p-3 text-sm text-ink-600">{order.notes}</p>}

        <div className="overflow-x-auto rounded-lg border border-ink-200">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-xs text-ink-500">
              <tr>
                <th className="px-3 py-2 font-medium">Product</th>
                <th className="px-3 py-2 text-right font-medium">Ordered</th>
                <th className="px-3 py-2 text-right font-medium">Received</th>
                <th className="px-3 py-2 text-right font-medium">Unit cost</th>
                {order.status !== "received" && order.status !== "cancelled" && <th className="px-3 py-2 text-right font-medium">Receive now</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {items.map((it) => {
                const p = nameMap.get(it.product_id);
                return (
                  <tr key={it.id}>
                    <td className="px-3 py-2 font-medium text-ink-900">{p?.name ?? "Unknown"}</td>
                    <td className="px-3 py-2 text-right font-mono">{it.quantity_ordered}</td>
                    <td className="px-3 py-2 text-right font-mono">{it.quantity_received}</td>
                    <td className="px-3 py-2 text-right font-mono">{formatMoney(it.unit_cost)}</td>
                    {order.status !== "received" && order.status !== "cancelled" && (
                      <td className="px-3 py-2 text-right">
                        <input className="input ml-auto w-20" type="number" min={0} max={it.quantity_ordered - it.quantity_received}
                          value={receiving[it.id] ?? ""} onChange={(e) => setReceiving((r) => ({ ...r, [it.id]: Number(e.target.value) || 0 }))} placeholder="0" />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {order.status !== "received" && order.status !== "cancelled" && (
          <div className="flex justify-end">
            <button className="btn-primary" onClick={doReceive} disabled={saving || Object.values(receiving).every((v) => !v)}>
              {saving ? <Spinner size={16} /> : null}Receive items
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ---------- Locations ---------- */

function Locations({ locations, toasts, onReload }: { locations: InventoryLocation[]; toasts: Toasts; onReload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);

  const add = async () => {
    if (!name.trim() || !code.trim()) { toasts.error("Name and code are required"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    try {
      await queueLocationSave(storeId, {
        id: newId(),
        name: name.trim(),
        code: code.trim().toUpperCase(),
        address: address.trim() || null,
      });
      toasts.success("Location added");
      setName(""); setCode(""); setAddress(""); setAdding(false); onReload();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not add location");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-3 sm:p-4 sm:p-6">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-ink-900">Storage locations</h3>
        <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add location</button>
      </div>
      {locations.length === 0 ? (
        <EmptyState title="No locations yet" description="Add a store, warehouse, or back room to track stock across locations." icon={<MapPin className="h-6 w-6" />} />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {locations.map((l) => (
            <div key={l.id} className="card p-4">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><MapPin className="h-4 w-4" /></div>
                <div><p className="text-sm font-semibold text-ink-900">{l.name}</p><p className="font-mono text-xs text-ink-400">{l.code}</p></div>
              </div>
              {l.address && <p className="mt-2 text-xs text-ink-500">{l.address}</p>}
            </div>
          ))}
        </div>
      )}
      {adding && (
        <Modal open onClose={() => setAdding(false)} title="Add location" size="sm">
          <div className="space-y-3">
            <div><span className="label">Name *</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Back Room" /></div>
            <div><span className="label">Code *</span><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. BACK" /></div>
            <div><span className="label">Address</span><input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" /></div>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setAdding(false)} disabled={saving}>Cancel</button>
            <button className="btn-primary" onClick={add} disabled={saving}>{saving ? <Spinner size={16} /> : null}Add location</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

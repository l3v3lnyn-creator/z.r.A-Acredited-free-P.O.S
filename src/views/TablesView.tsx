import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { RestaurantTable, TableStatus } from "../lib/types";
import { formatMoney } from "../lib/money";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { emptyTableHint, isOrderReady, orderStatusLabel } from "../lib/service";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { useBusinessMode } from "../hooks/useBusinessMode";
import { getActiveStoreId } from "../lib/activeStore";
import { newId } from "../lib/db";
import { queueTableSave, readTables, refreshTables } from "../lib/repo/catalog";
import type { Toasts } from "../hooks/useToasts";

const STATUS_OPTIONS: { value: TableStatus; label: string; color: string; dot: string; bg: string; bar: string }[] = [
  { value: "available", label: "Available", color: "text-brand-700", dot: "bg-brand-500", bg: "bg-brand-50/60", bar: "bg-brand-500" },
  { value: "occupied", label: "Occupied", color: "text-rose-700", dot: "bg-rose-500", bg: "bg-rose-50/60", bar: "bg-rose-400" },
  { value: "reserved", label: "Reserved", color: "text-accent-700", dot: "bg-accent-500", bg: "bg-accent-50/60", bar: "bg-accent-400" },
  { value: "cleaning", label: "Cleaning", color: "text-secondary-700", dot: "bg-secondary-500", bg: "bg-secondary-50/60", bar: "bg-secondary-400" },
];

const STATUS_CARD_STYLES: Record<TableStatus, string> = {
  available: "hover:border-brand-300/80",
  occupied: "hover:border-rose-300/80",
  reserved: "hover:border-accent-300/80",
  cleaning: "hover:border-secondary-300/80",
};

interface TableOrderInfo { orderNumber: string; total: number; status: string; createdAt: string; }

export function TablesView({ toasts }: { toasts: Toasts }) {
  const { locationId } = useActiveLocation();
  const { isHospitality } = useBusinessMode();
  const spaceLabel = isHospitality ? "space" : "table";
  const spaceLabelPlural = isHospitality ? "spaces" : "tables";
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [tableOrders, setTableOrders] = useState<Record<string, TableOrderInfo>>({});
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<RestaurantTable | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<RestaurantTable | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TableStatus | "all" | "ready">("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    const storeId = getActiveStoreId();
    try {
      if (storeId) {
        const cached = await readTables(storeId);
        if (cached.length > 0) {
          setTables(locationId && locationId !== "all" ? cached.filter((t) => t.location_id === locationId) : cached);
        }
        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          await refreshTables(storeId);
          const fresh = await readTables(storeId);
          setTables(locationId && locationId !== "all" ? fresh.filter((t) => t.location_id === locationId) : fresh);
        }
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const { data } = await supabase.from("restaurant_orders").select("id, order_number, table_id, total, created_at, status").in("status", ["open", "sent", "preparing", "ready", "served"]);
      if (data) {
        const map: Record<string, TableOrderInfo> = {};
        for (const o of data as { order_number: string; table_id: string | null; total: number; created_at: string; status: string }[]) {
          if (o.table_id) map[o.table_id] = { orderNumber: o.order_number, total: Number(o.total), status: o.status, createdAt: o.created_at };
        }
        setTableOrders(map);
      }
    } catch {
      /* offline: keep the cached floor plan */
    } finally {
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => { load(); }, [load]);

  const statusCounts = tables.reduce((acc, t) => { acc[t.status] = (acc[t.status] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  const totalSeats = tables.reduce((s, t) => s + t.seats, 0);
  const occupiedOrders = Object.values(tableOrders).length;
  const readyCount = tables.filter((t) => isOrderReady(tableOrders[t.id]?.status)).length;

  const filteredTablesBySection = useMemo(() => {
    const q = query.trim().toLowerCase();
    const groups: Record<string, RestaurantTable[]> = {};
    for (const t of tables) {
      const order = tableOrders[t.id];
      if (statusFilter === "ready" && !isOrderReady(order?.status)) continue;
      if (statusFilter !== "all" && statusFilter !== "ready" && t.status !== statusFilter) continue;
      if (q) {
        const haystack = [t.table_number, t.section, order?.orderNumber].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      const sec = t.section ?? "Main";
      if (!groups[sec]) groups[sec] = [];
      groups[sec].push(t);
    }
    return groups;
  }, [tables, tableOrders, statusFilter, query]);

  const updateStatus = async (table: RestaurantTable, status: TableStatus) => {
    const storeId = getActiveStoreId();
    if (!storeId) return;
    setBusyId(table.id);
    try {
      await queueTableSave(storeId, { id: table.id, status });
      setTables((rows) => rows.map((t) => (t.id === table.id ? { ...t, status } : t)));
      toasts.success(`${spaceLabel} ${table.table_number} marked ${status}`);
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not update status");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar">
        <div>
          <p className="eyebrow">Floor Plan · Layout</p>
          <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900 sm:text-[22px]">{isHospitality ? "Floor Spaces" : "Dining Tables"}</h2>
          <p className="mt-0.5 text-[11px] font-medium text-ink-500">
            {tables.length} {spaceLabelPlural} · {totalSeats} {isHospitality ? "guests" : "seats"}
            {readyCount > 0 && <span className="font-semibold text-success-700"> · {readyCount} ready to serve</span>}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {occupiedOrders > 0 && <span className="chip-brand text-[10px]">{occupiedOrders} active</span>}
          {readyCount > 0 && (
            <button
              onClick={() => setStatusFilter((current) => current === "ready" ? "all" : "ready")}
              className={`chip text-[10px] ring-1 ring-inset transition ${statusFilter === "ready" ? "bg-success-600 text-white ring-success-600" : "bg-success-50 text-success-700 ring-success-200 hover:bg-success-100"}`}
              aria-pressed={statusFilter === "ready"}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {readyCount} ready
            </button>
          )}
          <button className="btn-primary text-xs" onClick={() => setCreating(true)}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            Add {spaceLabel}
          </button>
        </div>
      </div>
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-ink-200/60 bg-ink-50/40 px-4 py-2.5">
        <div className="relative min-w-[170px] flex-1">
          <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
          <input
            className="input py-1.5 pl-9 pr-8 text-sm"
            placeholder={`Search ${spaceLabelPlural}, section or order…`}
            aria-label={`Search ${spaceLabelPlural}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-ink-400 transition hover:bg-ink-100 hover:text-ink-700" aria-label="Clear search">×</button>
          )}
        </div>
        <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto">
          {([
            { key: "all", label: "All", count: tables.length, dot: "bg-ink-400" },
            ...STATUS_OPTIONS.map((s) => ({ key: s.value, label: s.label, count: statusCounts[s.value] ?? 0, dot: s.dot })),
            { key: "ready", label: "Ready", count: readyCount, dot: "bg-success-500" },
          ] as { key: TableStatus | "all" | "ready"; label: string; count: number; dot: string }[]).map((filter) => {
            const active = statusFilter === filter.key;
            return (
              <button
                key={filter.key}
                onClick={() => setStatusFilter(filter.key)}
                aria-pressed={active}
                className={`flex flex-shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${active ? (filter.key === "ready" ? "border-success-600 bg-success-600 text-white shadow-sm" : "border-brand-700 bg-brand-700 text-white shadow-sm") : "border-ink-200 bg-white text-ink-600 hover:border-ink-300 hover:bg-ink-50"}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-white/80" : filter.dot}`} />
                {filter.label}
                <span className={`text-[10px] font-bold ${active ? "text-white/80" : "text-ink-400"}`}>{filter.count}</span>
              </button>
            );
          })}
        </div>
      </div>
      {loading ? (
        <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={28} /></div>
      ) : tables.length === 0 ? (
        <EmptyState title={`No ${isHospitality ? "spaces" : "dining tables"}`} description={`Add your ${isHospitality ? "venue's spaces" : "restaurant's tables"} to start taking orders.`} action={<button className="btn-primary" onClick={() => setCreating(true)}>+ Add {spaceLabel}</button>} />
      ) : Object.keys(filteredTablesBySection).length === 0 ? (
        <EmptyState
          title={`No ${spaceLabelPlural} match`}
          description="Try a different search or status filter."
          action={<button className="btn-outline" onClick={() => { setQuery(""); setStatusFilter("all"); }}>Clear filters</button>}
        />
      ) : (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="space-y-6">
            {Object.entries(filteredTablesBySection).map(([section, sectionTables]) => (
              <div key={section}>
                <div className="mb-3 flex items-center gap-3">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent-400" />
                  <h3 className="section-label">{section}</h3>
                  <span className="text-[11px] font-medium text-ink-400">{sectionTables.length} {spaceLabelPlural} · {sectionTables.reduce((s, t) => s + t.seats, 0)} {isHospitality ? "guests" : "seats"}</span>
                  <div className="divider" />
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 animate-stagger">
                  {sectionTables.map((t) => {
                    const statusInfo = STATUS_OPTIONS.find((s) => s.value === t.status) ?? STATUS_OPTIONS[0];
                    const order = tableOrders[t.id];
                    const ready = isOrderReady(order?.status);
                    const quickAction: { label: string; next: TableStatus } | null = !order && t.status === "cleaning"
                      ? { label: isHospitality ? "Mark ready" : "Mark clean", next: "available" }
                      : !order && t.status === "reserved"
                        ? { label: isHospitality ? "Check in" : "Seat guests", next: "occupied" }
                        : !order && t.status === "available"
                          ? { label: isHospitality ? "Hold space" : "Reserve", next: "reserved" }
                          : null;
                    return (
                      <div key={t.id} className={`space-card group flex min-h-[152px] flex-col p-4 ${STATUS_CARD_STYLES[t.status]} ${ready ? "border-success-300 ring-1 ring-success-200/60" : ""}`}>
                        <span className={`absolute inset-x-0 top-0 h-[3px] ${ready ? "bg-success-500" : statusInfo.bar}`} />
                        <div className="flex w-full items-start justify-between gap-2">
                          <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${statusInfo.bg} ${statusInfo.color}`}>
                            {isHospitality
                              ? <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 20V9M21 20v-6a3 3 0 0 0-3-3H8v6M3 17h18M7 11V8a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3" /></svg>
                              : <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9h18M5 9v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M9 13h6" /></svg>}
                          </div>
                          <span className={`chip text-[9px] uppercase tracking-[0.07em] ${ready ? "bg-success-50 text-success-700 ring-1 ring-inset ring-success-200" : `${statusInfo.bg} ${statusInfo.color}`}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${ready ? "animate-pulse bg-success-500" : statusInfo.dot} ${t.status === "occupied" && !ready ? "animate-pulse" : ""}`} />
                            {ready ? "Ready" : statusInfo.label}
                          </span>
                        </div>
                        <div className="mt-3 w-full">
                          <p className="font-display text-2xl font-bold tracking-[-0.04em] text-ink-900">{t.table_number}</p>
                          <p className="mt-0.5 text-[10px] font-medium text-ink-400">{t.seats} {isHospitality ? "guests" : "seats"}</p>
                        </div>
                        <div className="mt-auto w-full border-t border-ink-100 pt-2.5">
                          {order ? (
                            <div className="mb-1 flex items-end justify-between gap-2">
                              <div className="min-w-0">
                                <p className={`text-[12px] font-bold ${ready ? "text-success-700" : "text-ink-800"}`}>{formatMoney(order.total)}</p>
                                <p className={`mt-0.5 truncate text-[9px] ${ready ? "font-semibold text-success-700" : "text-ink-400"}`}>{orderStatusLabel(order.status)}</p>
                              </div>
                              <span className={`h-2 w-2 flex-shrink-0 rounded-full ${ready ? "bg-success-500" : statusInfo.dot}`} />
                            </div>
                          ) : (
                            <p className={`mb-1 text-[9px] font-semibold uppercase tracking-[0.09em] ${t.status === "cleaning" ? "text-secondary-600" : t.status === "reserved" ? "text-accent-600" : "text-ink-400"}`}>{emptyTableHint(t.status)}</p>
                          )}
                          {quickAction && (
                            <button
                              className="mb-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-brand-200/70 bg-brand-50 px-2 py-1.5 text-[10px] font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50"
                              onClick={() => updateStatus(t, quickAction.next)}
                              disabled={busyId === t.id}
                            >
                              {busyId === t.id ? <Spinner size={12} /> : quickAction.label}
                            </button>
                          )}
                          <div className="flex gap-1">
                            <button className="btn-ghost flex-1 px-1 py-1 text-[10px] text-ink-500 hover:text-ink-800" onClick={() => setEditing(t)}>Edit</button>
                            <button className="btn-ghost flex-1 px-1 py-1 text-[10px] text-rose-500 hover:bg-rose-50 hover:text-rose-700" onClick={() => setDeleting(t)}>Delete</button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {creating && <TableForm toasts={toasts} locationId={locationId} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
      {editing && <TableForm toasts={toasts} locationId={locationId} table={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {deleting && <DeleteTableConfirm table={deleting} toasts={toasts} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); load(); }} />}
    </div>
  );
}

function TableForm({ table, onClose, onSaved, toasts, locationId }: { table?: RestaurantTable; onClose: () => void; onSaved: () => void; toasts: Toasts; locationId: string | "all" }) {
  const { isHospitality } = useBusinessMode();
  const spaceLabel = isHospitality ? "space" : "table";
  const SpaceLabel = isHospitality ? "Space" : "Table";
  const [tableNumber, setTableNumber] = useState(table?.table_number ?? "");
  const [seats, setSeats] = useState(String(table?.seats ?? 4));
  const [section, setSection] = useState(table?.section ?? "");
  const [status, setStatus] = useState<TableStatus>(table?.status ?? "available");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!tableNumber.trim()) { toasts.error(`${SpaceLabel} name is required`); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    const locId = locationId && locationId !== "all" ? locationId : null;
    try {
      await queueTableSave(storeId, {
        id: table?.id ?? newId(),
        table_number: tableNumber.trim(),
        seats: Number(seats) || 4,
        section: section.trim() || null,
        status,
        location_id: table?.location_id ?? locId,
      });
      toasts.success(`${SpaceLabel} ${table ? "updated" : "added"}${typeof navigator !== "undefined" && navigator.onLine === false ? " offline — will sync" : ""}`);
      onSaved();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : `Could not save ${spaceLabel}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={table ? `Edit ${spaceLabel}` : `New ${spaceLabel}`} size="sm">
      <div className="space-y-3">
        <div>
          <span className="label">{SpaceLabel} number / name *</span>
          <input className="input" value={tableNumber} onChange={(e) => setTableNumber(e.target.value)} placeholder={isHospitality ? "e.g. Room 101, Suite 2" : "e.g. T1, Patio 3"} autoFocus />
        </div>
        <div>
          <span className="label">{isHospitality ? "Guest capacity" : "Seats"}</span>
          <input className="input" type="number" min={1} max={20} value={seats} onChange={(e) => setSeats(e.target.value)} />
        </div>
        <div>
          <span className="label">Section</span>
          <input className="input" value={section} onChange={(e) => setSection(e.target.value)} placeholder={isHospitality ? "e.g. Rooms, Restaurant, Pool" : "e.g. Main, Patio, Bar"} />
        </div>
        <div>
          <span className="label">Status</span>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value as TableStatus)}>
            {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}{table ? "Save changes" : `Add ${spaceLabel}`}</button>
      </div>
    </Modal>
  );
}

function DeleteTableConfirm({ table, toasts, onClose, onDeleted }: { table: RestaurantTable; toasts: Toasts; onClose: () => void; onDeleted: () => void }) {
  const { isHospitality } = useBusinessMode();
  const spaceLabel = isHospitality ? "space" : "table";
  const SpaceLabel = isHospitality ? "Space" : "Table";
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toasts.info(`Deleting a ${spaceLabel} needs a connection. Reconnect to continue.`);
      return;
    }
    setBusy(true);
    const { error } = await supabase.from("restaurant_tables").delete().eq("id", table.id);
    setBusy(false);
    if (error) { toasts.error(error.message); return; }
    toasts.success(`${SpaceLabel} ${table.table_number} deleted`);
    onDeleted();
  };
  return (
    <Modal open onClose={onClose} title={`Delete ${spaceLabel}`} size="sm">
      <p className="text-sm text-ink-700">Delete <span className="font-semibold text-ink-900">{SpaceLabel} {table.table_number}</span>?</p>
      <p className="mt-1 text-xs text-ink-400">Open orders on this {spaceLabel} will keep their data.</p>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn-danger" onClick={confirm} disabled={busy}>{busy ? <Spinner size={16} /> : null}Delete</button>
      </div>
    </Modal>
  );
}

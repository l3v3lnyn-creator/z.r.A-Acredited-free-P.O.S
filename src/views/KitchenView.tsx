import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { OrderItem, RestaurantOrder, OrderCourse } from "../lib/types";
import { formatMoney } from "../lib/money";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { useBusinessMode } from "../hooks/useBusinessMode";
import type { Toasts } from "../hooks/useToasts";

interface KitchenTicket extends RestaurantOrder {
  items: OrderItem[];
}

const COURSE_ORDER: Record<OrderCourse, number> = { starter: 0, main: 1, side: 2, dessert: 3, drinks: 4, none: 5 };
const COURSE_LABELS: Record<OrderCourse, string> = { starter: "Starters", main: "Mains", side: "Sides", dessert: "Desserts", drinks: "Drinks", none: "Other" };

const ITEM_STATUS_COLORS: Record<string, string> = {
  pending: "bg-warning-100 text-warning-700",
  preparing: "bg-secondary-100 text-secondary-700",
  ready: "bg-success-100 text-success-700",
  served: "bg-ink-100 text-ink-500",
  cancelled: "bg-error-100 text-error-700",
};

function elapsedMins(iso: string): number { return Math.floor((Date.now() - new Date(iso).getTime()) / 60000); }
function elapsedLabel(iso: string): string { const m = elapsedMins(iso); if (m < 1) return "just now"; if (m < 60) return `${m}m ago`; return `${Math.floor(m / 60)}h ${m % 60}m ago`; }

export function KitchenView({ toasts }: { toasts: Toasts }) {
  const { locationId } = useActiveLocation();
  const { isHospitality } = useBusinessMode();
  const venueLabel = isHospitality ? "Service" : "Kitchen";
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"active" | "ready" | "all">("active");
  const [stationFilter, setStationFilter] = useState<"all" | "hot" | "cold" | "bar">("all");
  const [soundOn, setSoundOn] = useState(true);
  const prevTicketCount = useRef(0);
  const audioCtx = useRef<AudioContext | null>(null);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      let q = supabase.from("restaurant_orders").select("*, restaurant_order_items(*)").order("created_at", { ascending: true });
      if (locationId && locationId !== "all") q = q.eq("location_id", locationId);
      if (filter === "active") q = q.in("status", ["sent", "preparing"]);
      else if (filter === "ready") q = q.in("status", ["ready"]);
      else q = q.in("status", ["sent", "preparing", "ready", "served"]);
      const { data, error } = await q;
      if (error) return;
      const sorted = ((data as (RestaurantOrder & { restaurant_order_items?: OrderItem[] })[]) ?? [])
        .map((o) => ({ ...o, items: o.restaurant_order_items ?? [] }))
        .sort((a, b) => {
          const aReady = a.items.every((i) => i.status === "ready" || i.status === "served" || i.status === "cancelled");
          const bReady = b.items.every((i) => i.status === "ready" || i.status === "served" || i.status === "cancelled");
          if (aReady && !bReady) return -1;
          if (!aReady && bReady) return 1;
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        });
      setTickets(sorted);
    } catch {
      /* offline: keep the tickets already on screen */
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [locationId, filter]);

  useEffect(() => { load(); const interval = setInterval(() => load(false), 5000); return () => clearInterval(interval); }, [load]);

  useEffect(() => {
    if (!soundOn) { prevTicketCount.current = tickets.length; return; }
    if (tickets.length > prevTicketCount.current && prevTicketCount.current > 0) { playAlert(); }
    prevTicketCount.current = tickets.length;
  }, [tickets.length, soundOn]);

  const playAlert = () => {
    try {
      if (!audioCtx.current) audioCtx.current = new AudioContext();
      const ctx = audioCtx.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(660, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.4);
    } catch { /* AudioContext may not be available */ }
  };

  const stationMatches = (item: OrderItem) => {
    if (stationFilter === "all") return true;
    if (stationFilter === "hot") return ["main", "side", "starter", "none"].includes(item.course);
    if (stationFilter === "cold") return ["dessert"].includes(item.course);
    if (stationFilter === "bar") return ["drinks"].includes(item.course);
    return true;
  };

  const offlineKitchen = () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toasts.info("Kitchen updates need a connection. Reconnect to continue.");
      return true;
    }
    return false;
  };

  const updateItemStatus = async (item: OrderItem, status: OrderItem["status"]) => {
    if (offlineKitchen()) return;
    const { error } = await supabase.from("restaurant_order_items").update({ status, updated_at: new Date().toISOString() }).eq("id", item.id);
    if (error) { toasts.error(error.message); return; }
    const ticket = tickets.find((t) => t.id === item.order_id);
    if (ticket) {
      const allDone = ticket.items.every((i) => i.id === item.id ? status : (i.status === "ready" || i.status === "served" || i.status === "cancelled"));
      if (allDone && status === "ready") { await supabase.from("restaurant_orders").update({ status: "ready", updated_at: new Date().toISOString() }).eq("id", item.order_id); toasts.success(`Order ${ticket.order_number} ready for pickup`); }
      else if (status === "preparing") { await supabase.from("restaurant_orders").update({ status: "preparing", updated_at: new Date().toISOString() }).eq("id", item.order_id); }
      else if (status === "served") {
        // Serving the last active item should close the ticket even when staff
        // serve items one at a time instead of using "Mark all served".
        const remaining = ticket.items.filter((i) => i.id !== item.id && i.status !== "served" && i.status !== "cancelled");
        if (remaining.length === 0) {
          await supabase.from("restaurant_orders").update({ status: "served", updated_at: new Date().toISOString() }).eq("id", item.order_id);
          toasts.success(`Order ${ticket.order_number} served`);
        }
      }
    }
    load();
  };

  const markAllReady = async (ticket: KitchenTicket) => {
    // Respect the active station filter. Previously "Mark all ready" marked
    // every item on the ticket, including food while the bar station was
    // selected, and could close the whole ticket prematurely.
    const activeItems = ticket.items.filter((i) => (i.status === "pending" || i.status === "preparing") && stationMatches(i));
    if (activeItems.length === 0) return;
    if (offlineKitchen()) return;
    const { error } = await supabase.from("restaurant_order_items").update({ status: "ready", updated_at: new Date().toISOString() }).in("id", activeItems.map((i) => i.id));
    if (error) { toasts.error(error.message); return; }
    const updatedIds = new Set(activeItems.map((i) => i.id));
    const remaining = ticket.items.filter((i) => i.status !== "served" && i.status !== "cancelled" && !updatedIds.has(i.id));
    const allDone = remaining.every((i) => i.status === "ready");
    await supabase.from("restaurant_orders").update({ status: allDone ? "ready" : "preparing", updated_at: new Date().toISOString() }).eq("id", ticket.id);
    if (allDone) toasts.success(`Order ${ticket.order_number} ready for pickup`);
    else toasts.success(`${stationFilter === "all" ? "Items" : `${stationFilter} items`} ready on ${ticket.order_number}`);
    load();
  };

  const updateAllServed = async (ticket: KitchenTicket) => {
    const readyItems = ticket.items.filter((i) => i.status === "ready");
    if (readyItems.length === 0) return;
    if (offlineKitchen()) return;
    await supabase.from("restaurant_order_items").update({ status: "served", updated_at: new Date().toISOString() }).in("id", readyItems.map((i) => i.id));
    await supabase.from("restaurant_orders").update({ status: "served", updated_at: new Date().toISOString() }).eq("id", ticket.id);
    toasts.success(`Order ${ticket.order_number} served`);
    load();
  };

  const stats = useMemo(() => {
    let totalItems = 0, readyItems = 0;
    for (const t of tickets) { for (const i of t.items) { if (i.status !== "served" && i.status !== "cancelled") { totalItems++; if (i.status === "ready") readyItems++; } } }
    return { totalItems, pending: totalItems - readyItems, ready: readyItems };
  }, [tickets]);

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar">
        <div>
          <p className="eyebrow">{isHospitality ? "Front Desk · Dispatch" : "Service · Kitchen"}</p>
          <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900">{isHospitality ? "Service Display" : "Kitchen Display"}</h2>
          <p className="mt-0.5 text-[11px] font-medium text-ink-500">{tickets.length} tickets · {stats.pending} cooking · {stats.ready} ready · auto-refresh 5s</p>
          <p className="sr-only" aria-live="polite">{tickets.length} tickets, {stats.pending} cooking, {stats.ready} ready</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
            {(["all", "hot", "cold", "bar"] as const).map((s) => (
              <button key={s} onClick={() => setStationFilter(s)} aria-pressed={stationFilter === s} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold capitalize transition ${stationFilter === s ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>{s === "all" ? "All" : s}</button>
            ))}
          </div>
          <div className="flex items-center gap-0.5 rounded-xl border border-ink-200/60 bg-white/70 p-1 shadow-card">
            {(["active", "ready", "all"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold capitalize transition ${filter === f ? "bg-brand-700 text-white shadow-sm" : "text-ink-500 hover:bg-ink-900/[0.045] hover:text-ink-800"}`}>{f}</button>
            ))}
          </div>
          <button onClick={() => setSoundOn((v) => !v)} className="flex h-9 w-9 items-center justify-center rounded-xl border border-ink-200/60 bg-white/70 text-ink-600 shadow-card transition hover:border-ink-300 hover:bg-white" title={soundOn ? "Mute new order alert" : "Enable new order alert"} aria-label={soundOn ? "Mute new order alert" : "Enable new order alert"} aria-pressed={soundOn}>
            {soundOn ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14" /></svg> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="m23 9-6 6M17 9l6 6" /></svg>}
          </button>
          <button className="btn-ghost text-xs" onClick={() => load()} disabled={loading}>{loading ? <Spinner size={14} /> : null}Refresh</button>
        </div>
      </div>
      {loading && tickets.length === 0 ? (
        <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={28} /></div>
      ) : tickets.length === 0 ? (
        <EmptyState
          title="No tickets"
          description={filter === "active" ? `No active ${venueLabel.toLowerCase()} orders. New orders appear here automatically.` : filter === "ready" ? "No orders ready for pickup." : "No orders to display."}
          icon={<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 9h18M5 9v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" /></svg>}
          action={<button className="btn-outline" onClick={() => load()}>Refresh</button>}
        />
      ) : (
        <div className="flex-1 overflow-x-auto overflow-y-hidden">
          <div className="flex h-full gap-3 p-4 sm:p-5">
            {tickets.map((ticket) => {
              const activeItems = ticket.items.filter((i) => i.status !== "served" && i.status !== "cancelled");
              const visibleActiveItems = activeItems.filter(stationMatches);
              const itemCount = activeItems.reduce((sum, item) => sum + item.quantity, 0);
              const allReady = activeItems.length > 0 && activeItems.every((i) => i.status === "ready");
              const mins = elapsedMins(ticket.created_at);
              const isOld = mins >= 15;
              const isVeryOld = mins >= 25;
              const isNew = Date.now() - new Date(ticket.created_at).getTime() < 5 * 60 * 1000;
              const ticketLabel = isHospitality && ticket.table_number === "Delivery"
                ? "Room service"
                : isHospitality && ticket.table_number === "Takeaway"
                  ? "Walk-in"
                  : ticket.table_number ?? (isHospitality ? "Walk-in" : "Takeaway");

              const courseGroups: Record<string, OrderItem[]> = {};
              for (const item of ticket.items) { if (item.status === "served" || item.status === "cancelled") continue; if (!stationMatches(item)) continue; const c = item.course; if (!courseGroups[c]) courseGroups[c] = []; courseGroups[c].push(item); }
              const sortedCourses = Object.entries(courseGroups).sort(([a], [b]) => COURSE_ORDER[a as OrderCourse] - COURSE_ORDER[b as OrderCourse]);

              const headerBg = allReady ? "bg-gradient-to-r from-success-50 to-success-100/40" : isVeryOld ? "bg-gradient-to-r from-error-100 to-error-50" : isOld ? "bg-gradient-to-r from-error-50 to-error-100/30" : "bg-gradient-to-r from-ink-50 to-ink-100/40";
              const borderColor = allReady ? "border-success-300" : isVeryOld ? "border-error-400" : isOld ? "border-error-300" : "border-ink-200/70";

              return (
                <div key={ticket.id} className={`flex w-72 flex-shrink-0 flex-col overflow-hidden rounded-2xl border-2 bg-white shadow-card transition-all duration-200 hover:shadow-card-lg ${borderColor}`}>
                  <div className={`flex items-center justify-between px-3.5 py-2.5 ${headerBg}`}>
                    <div>
                      <p className="text-sm font-extrabold text-ink-900">{ticketLabel}</p>
                      <p className="text-[10px] text-ink-500">{ticket.order_number} · {itemCount} {itemCount === 1 ? "item" : "items"} · {elapsedLabel(ticket.created_at)}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-1">
                        {isNew && !allReady && <span className="chip bg-brand-600 px-1.5 py-0.5 text-[8px] font-bold text-white">NEW</span>}
                        <span className={`chip text-[9px] font-bold ${allReady ? "bg-success-200 text-success-800" : isVeryOld ? "bg-error-200 text-error-800" : isOld ? "bg-error-100 text-error-700" : "bg-warning-100 text-warning-700"}`}>
                          {allReady ? "READY" : isVeryOld ? `${mins}m!!` : isOld ? `${mins}m!` : `${mins}m`}
                        </span>
                      </div>
                      {ticket.party_size > 1 && <span className="text-[9px] text-ink-400">{ticket.party_size} guests</span>}
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-2.5">
                    {sortedCourses.length === 0 ? (
                      <div className="py-4 text-center">
                        <p className="text-[10px] text-ink-400">No {stationFilter === "all" ? "active" : stationFilter} items on this ticket</p>
                        {stationFilter !== "all" && (
                          <button onClick={() => setStationFilter("all")} className="mt-1 text-[10px] font-semibold text-brand-600 transition hover:text-brand-700 hover:underline">Show all stations</button>
                        )}
                      </div>
                    ) : (
                      sortedCourses.map(([course, items]) => (
                        <div key={course} className="mb-2.5">
                          <div className="mb-1.5 flex items-center gap-1.5">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-brand-600">{COURSE_LABELS[course as OrderCourse] ?? course}</span>
                            <div className="h-px flex-1 bg-ink-100" />
                          </div>
                          {items.map((item) => (
                            <div key={item.id} className={`mb-1.5 rounded-xl border p-2.5 transition-all ${item.status === "cancelled" ? "border-ink-100 opacity-50" : item.status === "ready" ? "border-success-200 bg-success-50/40" : "border-ink-200/70 bg-white hover:border-ink-300"}`}>
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-ink-900">
                                    <span className="font-bold text-brand-700">{item.quantity}×</span> {item.product_name}
                                  </p>
                                  {item.notes && <p className="mt-0.5 text-[10px] italic text-accent-700">"{item.notes}"</p>}
                                </div>
                                <span className={`chip flex-shrink-0 text-[8px] font-bold ${ITEM_STATUS_COLORS[item.status] ?? ""}`}>{item.status}</span>
                              </div>
                              {item.status === "pending" && (
                                <button onClick={() => updateItemStatus(item, "preparing")} aria-label={`Start preparing ${item.product_name}`} className="mt-2 w-full rounded-lg bg-brand-600 px-2 py-1.5 text-[10px] font-semibold text-white transition hover:bg-brand-700 active:scale-[0.98]">Start preparing</button>
                              )}
                              {item.status === "preparing" && (
                                <button onClick={() => updateItemStatus(item, "ready")} aria-label={`Mark ${item.product_name} ready`} className="mt-2 w-full rounded-lg bg-success-600 px-2 py-1.5 text-[10px] font-semibold text-white transition hover:bg-success-700 active:scale-[0.98]">Mark ready</button>
                              )}
                              {item.status === "ready" && (
                                <button onClick={() => updateItemStatus(item, "served")} aria-label={`Mark ${item.product_name} served`} className="mt-2 w-full rounded-lg bg-ink-200 px-2 py-1.5 text-[10px] font-semibold text-ink-700 transition hover:bg-ink-300 active:scale-[0.98]">Mark served</button>
                              )}
                            </div>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                  {visibleActiveItems.length > 0 && !allReady && (
                    <div className="border-t border-ink-200/70 p-2">
                      <button onClick={() => markAllReady(ticket)} className="w-full rounded-lg bg-success-600 px-2 py-2 text-xs font-bold text-white transition hover:bg-success-700 active:scale-[0.98]">
                        {stationFilter === "all" ? "Mark all ready" : `Mark ${stationFilter} ready`}
                      </button>
                    </div>
                  )}
                  {allReady && (
                    <div className="border-t border-success-200 p-2">
                      <button onClick={() => updateAllServed(ticket)} className="w-full rounded-lg bg-ink-800 px-2 py-2 text-xs font-bold text-white transition hover:bg-ink-900 active:scale-[0.98]">Mark all served & clear</button>
                    </div>
                  )}
                  <div className="flex items-center justify-between border-t border-ink-100 bg-ink-50/30 px-3 py-2">
                    <span className="text-[9px] font-medium text-ink-400">{itemCount} {itemCount === 1 ? "item" : "items"}</span>
                    <span className="text-xs font-bold text-ink-700">{formatMoney(Number(ticket.total))}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { InvoiceLine, OrderItem, RestaurantOrder, RestaurantTable, TableStatus, MenuItem, OrderCourse, ZraInvoice } from "../lib/types";
import { formatMoney, lineNet, lineTax, lineTaxable, genLocalId, vatLabel } from "../lib/money";
import { fiscaliseInvoice, mapFiscalResponse, getSaleDetails, buildZraReceiptUrl } from "../lib/zra";
import { requestPayment, pollPaymentStatus, confirmPayment, cancelPayment, getMmConfig, type MmProvider } from "../lib/mobileMoney";
import { useMenu } from "../hooks/useMenu";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { useBusinessMode } from "../hooks/useBusinessMode";
import { useZraSettings } from "../hooks/useZraSettings";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { handleImageError } from "../lib/images";
import { emptyTableHint, isOrderReady, orderStatusLabel } from "../lib/service";
import { getActiveStoreId } from "../lib/activeStore";
import { readTables, refreshTables } from "../lib/repo/catalog";
import { readZraPublic } from "../lib/repo/settings";
import { ReceiptModal, type ReceiptData, type TaxSummaryEntry } from "../components/ReceiptModal";
import type { Toasts } from "../hooks/useToasts";

type Screen = "tables" | "order";
type OrderType = "dine_in" | "takeaway" | "delivery";
type ServiceOrderType = Exclude<OrderType, "dine_in">;
type ServiceOrder = Pick<RestaurantOrder, "id" | "order_number" | "table_number" | "total" | "created_at" | "status" | "server_name">;

const SERVICE_ORDER_LABEL: Record<ServiceOrderType, string> = {
  takeaway: "Takeaway",
  delivery: "Delivery",
};

interface CartEntry {
  item: MenuItem;
  qty: number;
  course: OrderCourse;
  notes: string;
}

interface OrderDraft {
  locationKey: string;
  orderType: OrderType;
  activeTable: RestaurantTable | null;
  activeOrderId: string | null;
  cart: CartEntry[];
  customerName: string;
  partySize: number;
  serviceChargePct: number;
}

const ORDER_DRAFT_KEY = "lusaka:restaurant-order-draft";

const COURSES: { value: OrderCourse; label: string; short: string }[] = [
  { value: "none", label: "No course", short: "—" },
  { value: "starter", label: "Starter", short: "1st" },
  { value: "main", label: "Main", short: "Main" },
  { value: "side", label: "Side", short: "Side" },
  { value: "dessert", label: "Dessert", short: "Dess" },
  { value: "drinks", label: "Drinks", short: "Drk" },
];

const COURSE_ORDER: Record<OrderCourse, number> = { starter: 0, main: 1, side: 2, dessert: 3, drinks: 4, none: 5 };

const STATUS_STYLES: Record<TableStatus, { card: string; dot: string; badge: string; icon: string; iconBg: string; bar: string }> = {
  available: { card: "hover:border-brand-300/80", dot: "bg-brand-500", badge: "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100", icon: "text-brand-700", iconBg: "bg-brand-50 ring-1 ring-brand-100/80", bar: "bg-brand-500" },
  occupied: { card: "hover:border-rose-300/80", dot: "bg-rose-500", badge: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-100", icon: "text-rose-600", iconBg: "bg-rose-50 ring-1 ring-rose-100/80", bar: "bg-rose-400" },
  reserved: { card: "hover:border-accent-300/80", dot: "bg-accent-500", badge: "bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-200/70", icon: "text-accent-700", iconBg: "bg-accent-50 ring-1 ring-accent-200/70", bar: "bg-accent-400" },
  cleaning: { card: "hover:border-secondary-300/80", dot: "bg-secondary-500", badge: "bg-secondary-50 text-secondary-700 ring-1 ring-inset ring-secondary-100", icon: "text-secondary-600", iconBg: "bg-secondary-50 ring-1 ring-secondary-100", bar: "bg-secondary-400" },
};

function elapsedMins(iso: string): number { return Math.floor((Date.now() - new Date(iso).getTime()) / 60000); }
function elapsedLabel(iso: string): string { const m = elapsedMins(iso); if (m < 1) return "now"; if (m < 60) return `${m}m`; return `${Math.floor(m / 60)}h${m % 60}m`; }

export function RestaurantRegisterView({ toasts, onNavigate, cashierName }: { toasts: Toasts; onNavigate?: (tab: "tables" | "kitchen") => void; cashierName: string }) {
  const { locationId } = useActiveLocation();
  const { isHospitality } = useBusinessMode();
  const { settings: zraSettings, loading: zraSettingsLoading } = useZraSettings();
  const { categories: menuCategories, items: menuItems, loading, error, reload } = useMenu(locationId);
  const spaceLabel = isHospitality ? "space" : "table";
  const spaceLabelPlural = isHospitality ? "spaces" : "tables";
  const SpaceLabel = isHospitality ? "Space" : "Table";
  const serviceLabel = (type: ServiceOrderType) => isHospitality
    ? (type === "delivery" ? "Room service" : "Walk-in")
    : SERVICE_ORDER_LABEL[type];
  const [screen, setScreen] = useState<Screen>("tables");
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [tableOrders, setTableOrders] = useState<Record<string, { orderNumber: string; total: number; createdAt: string; status: string }>>({});
  const [serviceOrders, setServiceOrders] = useState<ServiceOrder[]>([]);
  const [activeTable, setActiveTable] = useState<RestaurantTable | null>(null);
  const [activeOrder, setActiveOrder] = useState<RestaurantOrder | null>(null);
  const [sentItems, setSentItems] = useState<OrderItem[]>([]);
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [orderType, setOrderType] = useState<OrderType>("dine_in");
  const [customerName, setCustomerName] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [tableQuery, setTableQuery] = useState("");
  const [tableStatusFilter, setTableStatusFilter] = useState<"all" | TableStatus | "ready">("all");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [partySize, setPartySize] = useState(1);
  const [serviceChargePct, setServiceChargePct] = useState(0);
  const [sendingToKitchen, setSendingToKitchen] = useState(false);
  const [loadingTables, setLoadingTables] = useState(true);
  const [, setTick] = useState(0);
  const draftRestored = useRef(false);

  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30000); return () => clearInterval(t); }, []);

  // Protect unsent items if the cashier refreshes or closes the tab mid-order.
  useEffect(() => {
    if (cart.length === 0) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [cart.length]);

  const loadTables = useCallback(async () => {
    setLoadingTables(true);
    const storeId = getActiveStoreId();
    try {
      // Paint from the local cache first so the floor plan appears instantly,
      // and stays usable when the machine has no internet.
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

      const { data, error: err } = await supabase
        .from("restaurant_orders")
        .select("id, order_number, table_id, table_number, server_name, total, created_at, status")
        .in("status", ["open", "sent", "preparing", "ready", "served"])
        .order("created_at", { ascending: true });
      if (err) return;
      const map: Record<string, { orderNumber: string; total: number; createdAt: string; status: string }> = {};
      const service: ServiceOrder[] = [];
      for (const o of (data ?? []) as (ServiceOrder & { table_id: string | null })[]) {
        if (o.table_id) map[o.table_id] = { orderNumber: o.order_number, total: Number(o.total), createdAt: o.created_at, status: o.status };
        else if (o.table_number === SERVICE_ORDER_LABEL.takeaway || o.table_number === SERVICE_ORDER_LABEL.delivery) service.push(o);
      }
      setTableOrders(map);
      setServiceOrders(service);
    } catch {
      // Offline or a dropped connection: keep whatever the cache showed.
    } finally {
      setLoadingTables(false);
    }
  }, [locationId]);

  useEffect(() => { loadTables(); }, [loadTables]);

  const hydrateOrder = (order: RestaurantOrder & { restaurant_order_items?: OrderItem[] }, fallbackSeats = 1) => {
    setActiveOrder(order);
    const items = order.restaurant_order_items ?? [];
    setSentItems(items.filter((i) => i.status !== "pending" && i.status !== "cancelled"));
    const pending = items.filter((i) => i.status === "pending");
    if (pending.length > 0) {
      setCart(pending.map((i) => {
        const item = menuItems.find((m) => m.id === i.product_id || m.zra_product_id === i.product_id);
        return { item: item ?? { ...({} as MenuItem), id: i.product_id, plu: i.plu, name: i.product_name, price: Number(i.unit_price), vat_cat: i.vat_cat as MenuItem["vat_cat"], is_available: true }, qty: i.quantity, course: i.course, notes: i.notes ?? "" };
      }));
    } else setCart([]);
    setPartySize(order.party_size ?? fallbackSeats);
    const subtotal = Number(order.subtotal) || 0;
    const charge = Number(order.service_charge) || 0;
    setServiceChargePct(subtotal > 0 && charge > 0 ? Math.round((charge / subtotal) * 100) : 0);
    setCustomerName(order.server_name ?? "");
  };

  // Restore an unsent order draft after a tab switch or accidental remount.
  useEffect(() => {
    if (draftRestored.current) return;
    draftRestored.current = true;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(ORDER_DRAFT_KEY); } catch { return; }
    if (!raw) return;
    let draft: OrderDraft | null = null;
    try { draft = JSON.parse(raw) as OrderDraft; } catch { try { sessionStorage.removeItem(ORDER_DRAFT_KEY); } catch { /* ignore */ } return; }
    if (!draft || draft.locationKey !== (locationId ?? "all") || !Array.isArray(draft.cart) || draft.cart.length === 0) {
      try { sessionStorage.removeItem(ORDER_DRAFT_KEY); } catch { /* ignore */ }
      return;
    }
    const restoredCart = draft.cart;
    const restoredOrderId = draft.activeOrderId;
    const restoredPartySize = draft.partySize ?? 1;
    const restoredCustomerName = draft.customerName ?? "";
    const restoredServiceChargePct = draft.serviceChargePct ?? 0;
    setOrderType(draft.orderType ?? "dine_in");
    setActiveTable(draft.activeTable ?? null);
    setCustomerName(restoredCustomerName);
    setPartySize(restoredPartySize);
    setServiceChargePct(restoredServiceChargePct);
    setCart(restoredCart);
    setScreen("order");
    toasts.info("Unsaved order restored");
    if (restoredOrderId && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      supabase.from("restaurant_orders").select("*, restaurant_order_items(*)").eq("id", restoredOrderId).maybeSingle().then(({ data }) => {
        if (!data) return;
        hydrateOrder(data as RestaurantOrder & { restaurant_order_items?: OrderItem[] }, restoredPartySize);
        // hydrateOrder replaces the cart with pending DB lines; keep the
        // unsent lines and header edits that were restored from the draft.
        setCart(restoredCart);
        setCustomerName(restoredCustomerName);
        setPartySize(restoredPartySize);
        setServiceChargePct(restoredServiceChargePct);
      });
    }
  }, [locationId]);

  // Persist unsent items so switching tabs does not lose the order.
  useEffect(() => {
    if (cart.length === 0) { try { sessionStorage.removeItem(ORDER_DRAFT_KEY); } catch { /* ignore */ } return; }
    const draft: OrderDraft = {
      locationKey: locationId ?? "all",
      orderType,
      activeTable,
      activeOrderId: activeOrder?.id ?? null,
      cart,
      customerName,
      partySize,
      serviceChargePct,
    };
    try { sessionStorage.setItem(ORDER_DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage may be full or disabled */ }
  }, [cart, orderType, activeTable, activeOrder, customerName, partySize, serviceChargePct, locationId]);

  const openTable = async (table: RestaurantTable) => {
    if (table.status === "cleaning") toasts.info(`${SpaceLabel} ${table.table_number} is marked for cleaning`);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toasts.info(`Opening a saved ${spaceLabel} order needs a connection. Reconnect to continue.`);
      return;
    }
    setActiveTable(table);
    setOrderType("dine_in");
    setCustomerName("");
    setServiceChargePct(0);
    const { data: existingOrder } = await supabase
      .from("restaurant_orders")
      .select("*, restaurant_order_items(*)")
      .eq("table_id", table.id)
      .in("status", ["open", "sent", "preparing", "ready", "served"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingOrder) {
      hydrateOrder(existingOrder as RestaurantOrder & { restaurant_order_items?: OrderItem[] }, table.seats);
    } else {
      setActiveOrder(null);
      setSentItems([]);
      setCart([]);
      setPartySize(table.seats);
    }
    setScreen("order");
  };

  const openServiceOrder = async (orderId: string, type: ServiceOrderType) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toasts.info("Opening a saved order needs a connection. Reconnect to continue.");
      return;
    }
    const { data: existingOrder, error: orderErr } = await supabase
      .from("restaurant_orders")
      .select("*, restaurant_order_items(*)")
      .eq("id", orderId)
      .maybeSingle();
    if (orderErr || !existingOrder) { toasts.error(orderErr?.message ?? "Could not open order"); return; }
    setActiveTable(null);
    setOrderType(type);
    hydrateOrder(existingOrder as RestaurantOrder & { restaurant_order_items?: OrderItem[] }, 1);
    setScreen("order");
  };

  const startServiceOrder = (type: ServiceOrderType) => {
    setActiveTable(null);
    setActiveOrder(null);
    setSentItems([]);
    setCart([]);
    setPartySize(1);
    setServiceChargePct(0);
    setCustomerName("");
    setOrderType(type);
    setScreen("order");
  };

  const categories = useMemo(() => ["all", ...menuCategories.map((c) => c.name)], [menuCategories]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return menuItems.filter((p) => {
      if (!p.is_available) return false;
      if (category !== "all") { const cat = menuCategories.find((c) => c.name === category); if (!cat || p.category_id !== cat.id) return false; }
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.plu.toLowerCase().includes(q) || (p.description && p.description.toLowerCase().includes(q));
    });
  }, [menuItems, menuCategories, query, category]);

  const tableCounts = useMemo(() => {
    const counts: Record<TableStatus, number> = { available: 0, occupied: 0, reserved: 0, cleaning: 0 };
    for (const t of tables) counts[t.status] += 1;
    return counts;
  }, [tables]);

  const readyTableCount = useMemo(() => tables.filter((t) => isOrderReady(tableOrders[t.id]?.status)).length, [tables, tableOrders]);
  const activeOrderCount = useMemo(() => Object.keys(tableOrders).length, [tableOrders]);

  const filteredTablesBySection = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    const groups: Record<string, RestaurantTable[]> = {};
    for (const t of tables) {
      const order = tableOrders[t.id];
      if (tableStatusFilter === "ready" && !isOrderReady(order?.status)) continue;
      if (tableStatusFilter !== "all" && tableStatusFilter !== "ready" && t.status !== tableStatusFilter) continue;
      if (q) {
        const haystack = [t.table_number, t.section, order?.orderNumber].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      const sec = t.section ?? "Main";
      if (!groups[sec]) groups[sec] = [];
      groups[sec].push(t);
    }
    return groups;
  }, [tables, tableOrders, tableStatusFilter, tableQuery]);

  const cartQtyById = useMemo(() => {
    const qty: Record<string, number> = {};
    for (const line of cart) qty[line.item.id] = (qty[line.item.id] ?? 0) + line.qty;
    return qty;
  }, [cart]);

  const totalItemCount = cart.reduce((sum, line) => sum + line.qty, 0) + sentItems.reduce((sum, item) => sum + item.quantity, 0);
  const unsentItemCount = cart.reduce((sum, line) => sum + line.qty, 0);

  const totals = useMemo(() => {
    let gross = 0, taxable = 0, tax = 0;
    for (const l of cart) { gross += lineNet(Number(l.item.price), l.qty); taxable += lineTaxable(Number(l.item.price), l.qty, l.item.vat_cat); tax += lineTax(Number(l.item.price), l.qty, l.item.vat_cat); }
    // Items already sent to the kitchen still count toward the order's VAT and
    // taxable totals. Previously only the unsent cart was included, so settling
    // a fully-sent order recorded zero VAT on the ZRA invoice.
    for (const i of sentItems) {
      taxable += lineTaxable(Number(i.unit_price), i.quantity, i.vat_cat);
      tax += lineTax(Number(i.unit_price), i.quantity, i.vat_cat);
    }
    const sentSubtotal = sentItems.reduce((s, i) => s + Number(i.line_total), 0);
    const combinedGross = gross + sentSubtotal;
    const serviceCharge = orderType === "dine_in" ? combinedGross * (serviceChargePct / 100) : 0;
    const total = combinedGross + serviceCharge;
    return { gross: combinedGross, newItemsGross: gross, sentSubtotal, taxable, tax, serviceCharge, total };
  }, [cart, sentItems, serviceChargePct, orderType]);

  const addToCart = (p: MenuItem) => setCart((c) => { const i = c.findIndex((l) => l.item.id === p.id && l.notes === ""); if (i >= 0) { const n = [...c]; n[i] = { ...n[i], qty: n[i].qty + 1 }; return n; } return [...c, { item: p, qty: 1, course: p.default_course ?? "none" as OrderCourse, notes: "" }]; });
  const setQty = (id: string, notes: string, qty: number) => setCart((c) => qty <= 0 ? c.filter((l) => l.item.id !== id || l.notes !== notes) : c.map((l) => (l.item.id === id && l.notes === notes) ? { ...l, qty } : l));
  const setCourse = (id: string, notes: string, course: OrderCourse) => setCart((c) => c.map((l) => (l.item.id === id && l.notes === notes) ? { ...l, course } : l));
  const setNotes = (id: string, oldNotes: string, newNotes: string) => setCart((c) => c.map((l) => (l.item.id === id && l.notes === oldNotes) ? { ...l, notes: newNotes } : l));
  const clearCart = () => setCart([]);

  const generateOrderNumber = async (): Promise<string> => {
    const today = new Date();
    const prefix = `ORD-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;
    const { count } = await supabase.from("restaurant_orders").select("*", { count: "exact", head: true }).like("order_number", `${prefix}%`);
    return `${prefix}-${String((count ?? 0) + 1).padStart(3, "0")}`;
  };

  const saveOrder = async (status: "open" | "sent" | "served"): Promise<RestaurantOrder | null> => {
    if (!activeTable && !activeOrder && orderType === "dine_in") return null;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toasts.info("Orders save to the server — reconnect to send this order.");
      return null;
    }
    const orderNumber = activeOrder?.order_number ?? await generateOrderNumber();
    const tableId = activeTable?.id ?? activeOrder?.table_id ?? null;
    // Non-table orders use table_number ("Takeaway" / "Delivery") as their
    // service type. This keeps them compatible with the existing order schema.
    const storedServiceLabel = orderType === "dine_in" ? null : SERVICE_ORDER_LABEL[orderType];
    const tableNumber = activeTable?.table_number ?? activeOrder?.table_number ?? storedServiceLabel;
    const locId = locationId && locationId !== "all" ? locationId : null;
    const orderPayload = {
      order_number: orderNumber,
      table_id: tableId,
      table_number: tableNumber,
      status,
      party_size: orderType === "dine_in" ? partySize : 1,
      server_name: orderType === "dine_in" ? (activeOrder?.server_name ?? null) : (customerName.trim() || null),
      subtotal: Number(totals.gross.toFixed(2)),
      tax: Number(totals.tax.toFixed(2)),
      service_charge: Number(totals.serviceCharge.toFixed(2)),
      total: Number(totals.total.toFixed(2)),
      location_id: locId,
    };
    let orderId: string;
    if (activeOrder) {
      const { error: updErr } = await supabase.from("restaurant_orders").update({ ...orderPayload, updated_at: new Date().toISOString() }).eq("id", activeOrder.id);
      if (updErr) { toasts.error(updErr.message); return null; }
      orderId = activeOrder.id;
      await supabase.from("restaurant_order_items").delete().eq("order_id", orderId).eq("status", "pending");
    } else {
      const { data: inserted, error: insErr } = await supabase.from("restaurant_orders").insert(orderPayload).select("id").maybeSingle();
      if (insErr || !inserted) { toasts.error(insErr?.message ?? "Failed to create order"); return null; }
      orderId = (inserted as { id: string }).id;
    }
    if (cart.length > 0) {
      const items = cart.map((l) => ({ order_id: orderId, product_id: l.item.id, product_name: l.item.name, plu: l.item.plu, quantity: l.qty, unit_price: Number(Number(l.item.price).toFixed(2)), line_total: Number(lineNet(Number(l.item.price), l.qty).toFixed(2)), vat_cat: l.item.vat_cat, course: l.course, notes: l.notes || null, status: "pending" }));
      const { error: itemErr } = await supabase.from("restaurant_order_items").insert(items);
      if (itemErr) { toasts.error(itemErr.message); return null; }
    }
    if (tableId && (status === "sent" || status === "served")) { await supabase.from("restaurant_tables").update({ status: "occupied", updated_at: new Date().toISOString() }).eq("id", tableId); }
    const { data: fullOrder } = await supabase.from("restaurant_orders").select("*, restaurant_order_items(*)").eq("id", orderId).maybeSingle();
    if (!fullOrder) return null;
    // PostgREST returns the embedded relation as `restaurant_order_items`, but
    // the rest of this view (and the ZRA invoice builder) consumes `items`.
    // Normalise it here so a freshly saved order has its lines available.
    const raw = fullOrder as RestaurantOrder & { restaurant_order_items?: OrderItem[] };
    return { ...raw, items: raw.restaurant_order_items ?? [] };
  };

  const sendToKitchen = async () => {
    if (cart.length === 0) { toasts.error("Add items before sending to kitchen"); return; }
    setSendingToKitchen(true);
    const order = await saveOrder("sent");
    setSendingToKitchen(false);
    if (order) {
      setActiveOrder(order);
      const items = order.items ?? [];
      setSentItems(items.filter((i) => i.status !== "pending"));
      toasts.success(`Order ${order.order_number} sent to kitchen`);
      const pendingIds = items.filter((i) => i.status === "pending").map((i) => i.id);
      if (pendingIds.length > 0) { await supabase.from("restaurant_order_items").update({ status: "preparing", updated_at: new Date().toISOString() }).in("id", pendingIds); }
      setCart([]);
      setSentItems(items.map((i) => i.status === "pending" ? { ...i, status: "preparing" } : i));
    }
  };

  const completeSale = async (paymentMethod: string, _tendered: number, mmRef?: { provider: MmProvider; msisdn: string; reference: string; manual: boolean }) => {
    if (!activeOrder && cart.length === 0) return;
    const order = await saveOrder("served");
    if (!order) return;
    const localid = genLocalId();
    const allItems = order.items ?? [];
    const taxable = allItems.reduce((s, l) => s + lineTaxable(Number(l.unit_price), l.quantity, l.vat_cat), 0);
    const tax = allItems.reduce((s, l) => s + lineTax(Number(l.unit_price), l.quantity, l.vat_cat), 0);
    const lines: InvoiceLine[] = allItems.map((l) => ({ plu: l.plu, qty: l.quantity, description: l.product_name, lineTotal: Number(l.line_total), discountPercent: 0, recommendedRetail: Number(l.unit_price), newQty: 0 }));
    const storeId = getActiveStoreId();
    const zra = storeId ? await readZraPublic(storeId) : null;
    const zraEnabled = zra?.enabled === true;
    const tpinVal = zraEnabled ? (zra?.tpin ?? "") : "";
    const branchId = zraEnabled ? (zra?.branchId ?? "") : "";
    const sandbox = zraEnabled && zra?.environment === "sandbox";
    const isMobileMoney = paymentMethod === "mobile_money" && !!mmRef;
    const paymentTypeCode = paymentMethod === "mobile_money" ? "06" : paymentMethod === "card" ? "05" : "01";
    // Do not let the ZRA retry job fiscalise an invoice before the customer
    // has actually paid. Mobile-money sales start in payment_pending.
    const { data: saleRows, error: insErr } = await supabase.rpc("record_sale", {
      p_invoice: {
        localid, tpin: tpinVal, user_name: cashierName, lines, refund: false, processed: false,
        sale_status: isMobileMoney ? "payment_pending" : zraEnabled ? "pending" : "not_required",
        kind: "NORMAL", sales_type: "N",
        tot_item_cnt: allItems.reduce((s, l) => s + l.quantity, 0),
        tot_taxbl_amt: Number(taxable.toFixed(2)),
        tot_tax_amt: Number(tax.toFixed(2)),
        tot_amt: Number(order.total),
        location_id: order.location_id ?? null,
      },
      p_decrement_stock: false,
    });
    const inserted = Array.isArray(saleRows) ? saleRows[0] : saleRows;
    if (insErr || !inserted) { toasts.error(`Failed to record sale: ${insErr?.message ?? "unknown"}`); return; }
    const invoiceId = (inserted as { invoice_id: string }).invoice_id;
    let localRcptNo = (inserted as { rcpt_no: number | null }).rcpt_no ?? null;
    const { error: linkErr } = await supabase.from("restaurant_orders").update({ invoice_id: invoiceId, updated_at: new Date().toISOString() }).eq("id", order.id);
    if (linkErr) toasts.error(`Sale recorded, but order link failed: ${linkErr.message}`);

    // Keep the order and table in service until payment is confirmed. The
    // previous flow marked both paid/cleaning before the USSD prompt was
    // approved, so a cancelled payment left a table that could not be retried.
    if (isMobileMoney) {
      if (mmRef.manual) {
        toasts.info("Waiting for cashier to confirm manual payment…");
        const outcome = await waitForManualConfirmation(mmRef.reference);
        if (outcome !== "success") {
          await supabase.from("zra_invoices").update({ sale_status: "payment_pending" }).eq("id", invoiceId);
          await supabase.from("restaurant_orders").update({ status: "served", updated_at: new Date().toISOString() }).eq("id", order.id);
          if (order.table_id) { await supabase.from("restaurant_tables").update({ status: "occupied", updated_at: new Date().toISOString() }).eq("id", order.table_id); }
          setCheckoutOpen(false);
          loadTables();
          if (outcome === "timeout") toasts.error("Payment not confirmed yet. Order left open — verify the provider before retrying.");
          else toasts.error("Payment cancelled. Order left open for another payment.");
          return;
        }
      } else {
        toasts.info("Waiting for customer to confirm on their phone…");
        const outcome = await waitForMmConfirmation(mmRef.reference);
        if (outcome !== "success") {
          await supabase.from("zra_invoices").update({ sale_status: "payment_pending" }).eq("id", invoiceId);
          await supabase.from("restaurant_orders").update({ status: "served", updated_at: new Date().toISOString() }).eq("id", order.id);
          if (order.table_id) { await supabase.from("restaurant_tables").update({ status: "occupied", updated_at: new Date().toISOString() }).eq("id", order.table_id); }
          setCheckoutOpen(false);
          loadTables();
          if (outcome === "timeout") toasts.error("Payment not confirmed yet. Order left open — verify the provider before retrying.");
          else toasts.error("Payment failed. Order left open for another payment.");
          return;
        }
      }
      // Payment is confirmed. Make the invoice eligible for ZRA retry, or
      // finalise it locally when ZRA compliance is off.
      if (zraEnabled) {
        await supabase.from("zra_invoices").update({ sale_status: "pending" }).eq("id", invoiceId);
      } else {
        const { data: localSale } = await supabase
          .from("zra_invoices")
          .update({ sale_status: "not_required" })
          .eq("id", invoiceId)
          .select("rcpt_no")
          .maybeSingle();
        localRcptNo = (localSale as { rcpt_no?: number | null } | null)?.rcpt_no ?? localRcptNo;
      }
    }

    const { error: paidErr } = await supabase.from("restaurant_orders").update({ status: "paid", updated_at: new Date().toISOString() }).eq("id", order.id);
    if (paidErr) toasts.error(`Payment received, but order could not be closed: ${paidErr.message}`);
    // A paid order is finished for the kitchen too. This matters for quick
    // counter sales, where items are created as "pending" and never sent.
    const { error: itemCloseErr } = await supabase.from("restaurant_order_items")
      .update({ status: "served", updated_at: new Date().toISOString() })
      .eq("order_id", order.id)
      .neq("status", "cancelled");
    if (itemCloseErr) toasts.error(`Payment received, but order items could not be closed: ${itemCloseErr.message}`);
    if (order.table_id) {
      const { error: tableErr } = await supabase.from("restaurant_tables").update({ status: "cleaning", updated_at: new Date().toISOString() }).eq("id", order.table_id);
      if (tableErr) toasts.error(`Payment received, but ${spaceLabel} could not be released: ${tableErr.message}`);
    }

    let mapped: Partial<ZraInvoice> = {};
    let fiscalStatus = "not_required";
    let fiscalised = false;
    let fiscalOk = false;
    let fiscalError: string | undefined;

    if (zraEnabled) {
      const result = await fiscaliseInvoice({ localid, user: cashierName, lines, payment_type_code: paymentTypeCode });
      fiscalOk = result.ok;
      fiscalError = result.error;
      mapped = mapFiscalResponse(result.data);
      fiscalStatus = result.ok ? (mapped.sale_status ?? "fiscalised") : "failed";
      fiscalised = fiscalStatus === "fiscalised";
      await supabase.from("zra_invoices").update({ ...mapped, sale_status: fiscalStatus }).eq("id", invoiceId);
    } else {
      await supabase.from("zra_invoices").update({ sale_status: "not_required" }).eq("id", invoiceId);
    }

    setCheckoutOpen(false);
    if (!zraEnabled) toasts.success("Order completed. Receipt issued locally (ZRA compliance off).");
    else if (fiscalised) toasts.success("Order completed and fiscalised with ZRA");
    else if (fiscalOk) toasts.info("Order completed. ZRA fiscal receipt is still pending.");
    else toasts.error(`Sale recorded, ZRA pending: ${fiscalError ?? "unknown"}`);
    setReceipt({ invoiceId, lines: allItems.map((l) => ({ description: l.product_name, qty: l.quantity, unitPrice: Number(l.unit_price), lineTotal: Number(l.line_total), vat: l.vat_cat as MenuItem["vat_cat"] })), subtotal: Number(order.subtotal), taxable: Number(taxable.toFixed(2)), tax: Number(tax.toFixed(2)), total: Number(order.total), paymentMethod, tendered: paymentMethod === "cash" ? _tendered : 0, change: paymentMethod === "cash" ? Math.max(0, _tendered - order.total) : 0, tpin: tpinVal, rcptNo: zraEnabled ? mapped.rcpt_no ?? null : localRcptNo, sdcId: mapped.sdc_id ?? null, mrcNo: mapped.mrc_no ?? null, intrlData: mapped.intrl_data ?? null, rcptSign: mapped.rcpt_sign ?? null, resultDt: mapped.result_dt ?? null, fiscalised, zraEnabled, createdAt: new Date().toISOString(), receiptUrl: mapped.receipt_url ?? (mapped.rcpt_sign && tpinVal && branchId ? buildZraReceiptUrl(tpinVal, branchId, mapped.rcpt_sign, sandbox) : null), serialNumber: mapped.serial_number ?? null, salesTaxSummary: Array.isArray(mapped.sales_tax_summary) ? (mapped.sales_tax_summary as TaxSummaryEntry[]) : null, saleNumber: mapped.sale_number ?? null, brandName: isHospitality ? "LUSAKA HOSPITALITY" : "LUSAKA RESTAURANT", footerText: isHospitality ? "Thank you for staying with us!" : "Thank you for dining with us!", cashierName });
    resetOrderState(); setScreen("tables"); loadTables(); reload();
    if (zraEnabled && fiscalOk) { fetchSaleDetailsForReceipt(invoiceId, tpinVal, branchId, sandbox); }
  };

  const fetchSaleDetailsForReceipt = async (invoiceId: string, tpin: string, branchId: string, sandbox: boolean) => {
    const details = await getSaleDetails(invoiceId);
    if (!details.ok) return;
    let receiptUrl = details.receipt_url ?? null;
    if (!receiptUrl && details.receipt_signature && tpin && branchId) { receiptUrl = buildZraReceiptUrl(tpin, branchId, details.receipt_signature, sandbox); }
    setReceipt((prev) => prev ? { ...prev, receiptUrl, serialNumber: details.serial_number ?? null, salesTaxSummary: Array.isArray(details.sales_tax_summary) ? (details.sales_tax_summary as TaxSummaryEntry[]) : null, saleNumber: details.sale_number ?? null } : prev);
  };

  const resetOrderState = () => {
    setActiveTable(null);
    setActiveOrder(null);
    setSentItems([]);
    setCart([]);
    setOrderType("dine_in");
    setCustomerName("");
    setServiceChargePct(0);
    setSummaryOpen(false);
    setCheckoutOpen(false);
    setLeaveConfirmOpen(false);
    setClearConfirmOpen(false);
    try { sessionStorage.removeItem(ORDER_DRAFT_KEY); } catch { /* ignore */ }
  };

  const backToTables = () => { resetOrderState(); setScreen("tables"); loadTables(); };

  // Do not silently throw away items that have not been sent to the kitchen.
  const requestBack = () => {
    if (cart.length > 0) { setLeaveConfirmOpen(true); return; }
    backToTables();
  };

  // ── TABLES SCREEN ──
  if (screen === "tables") {
    return (
      <div className="flex h-full flex-col">
        <div className="page-toolbar">
          <div className="min-w-0">
            <p className="eyebrow">{isHospitality ? "Front Desk" : "Dining Room"} · Service</p>
            <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900 sm:text-[22px]">Select a {SpaceLabel}</h2>
            <p className="mt-0.5 text-[11px] font-medium text-ink-500">
              {tables.length} {spaceLabelPlural} · {activeOrderCount} active {activeOrderCount === 1 ? "order" : "orders"}
              {readyTableCount > 0 && <span className="font-semibold text-success-700"> · {readyTableCount} ready to serve</span>}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {(["takeaway", "delivery"] as ServiceOrderType[]).map((type) => (
              <button
                key={type}
                className={`btn-outline text-xs ${type === "delivery" ? "border-secondary-200/80 bg-secondary-50/50 text-secondary-800 hover:border-secondary-300 hover:bg-secondary-50" : "border-accent-200/80 bg-accent-50/50 text-accent-800 hover:border-accent-300 hover:bg-accent-50"}`}
                onClick={() => startServiceOrder(type)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                {serviceLabel(type)}
              </button>
            ))}
            {readyTableCount > 0 && (
              <button
                onClick={() => setTableStatusFilter((current) => current === "ready" ? "all" : "ready")}
                className={`chip text-[10px] ring-1 ring-inset transition ${tableStatusFilter === "ready" ? "bg-success-600 text-white ring-success-600" : "bg-success-50 text-success-700 ring-success-200 hover:bg-success-100"}`}
                aria-pressed={tableStatusFilter === "ready"}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {readyTableCount} ready
              </button>
            )}
            <button className="btn-outline px-2.5 text-xs" onClick={loadTables} disabled={loadingTables} aria-label={`Refresh ${spaceLabelPlural}`} title="Refresh">
              {loadingTables ? <Spinner size={14} /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" /></svg>}
              <span className="hidden sm:inline">Refresh</span>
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
              value={tableQuery}
              onChange={(e) => setTableQuery(e.target.value)}
            />
            {tableQuery && (
              <button
                type="button"
                onClick={() => setTableQuery("")}
                className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
          <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto">
            {([
              { key: "all" as const, label: "All", count: tables.length, dot: "bg-ink-400" },
              { key: "available" as const, label: "Available", count: tableCounts.available, dot: "bg-brand-500" },
              { key: "occupied" as const, label: "Occupied", count: tableCounts.occupied, dot: "bg-rose-500" },
              { key: "reserved" as const, label: "Reserved", count: tableCounts.reserved, dot: "bg-accent-500" },
              { key: "cleaning" as const, label: "Cleaning", count: tableCounts.cleaning, dot: "bg-secondary-500" },
              { key: "ready" as const, label: "Ready", count: readyTableCount, dot: "bg-success-500" },
            ]).map((filter) => {
              const active = tableStatusFilter === filter.key;
              return (
                <button
                  key={filter.key}
                  onClick={() => setTableStatusFilter(filter.key)}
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
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {serviceOrders.length > 0 && (
            <section className="mb-7">
              <div className="mb-3 flex items-center gap-3">
                <span className="h-1.5 w-1.5 rounded-full bg-accent-400" />
                <h3 className="section-label">{isHospitality ? "Walk-in & room service" : "Takeaway & delivery"}</h3>
                <span className="text-[11px] font-medium text-ink-400">{serviceOrders.length} open</span>
                <div className="divider" />
              </div>
              <div className="grid grid-cols-2 gap-3 animate-stagger sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                {serviceOrders.map((o) => {
                  const type: ServiceOrderType = o.table_number === SERVICE_ORDER_LABEL.delivery ? "delivery" : "takeaway";
                  const isDelivery = type === "delivery";
                  const ready = isOrderReady(o.status);
                  return (
                    <button key={o.id} onClick={() => openServiceOrder(o.id, type)}
                      aria-label={`Open ${serviceLabel(type)} order ${o.order_number}`}
                      className={`space-card group flex flex-col items-start gap-3 p-4 ${ready ? "border-success-300 ring-1 ring-success-200/60" : ""}`}>
                      <span className={`absolute inset-x-0 top-0 h-[3px] ${ready ? "bg-success-500" : isDelivery ? "bg-secondary-400" : "bg-accent-400"}`} />
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className={`chip text-[9px] uppercase tracking-[0.08em] ${isDelivery ? "bg-secondary-50 text-secondary-700 ring-1 ring-inset ring-secondary-100" : "bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-200/70"}`}>{serviceLabel(type)}</span>
                        <span className={`h-2 w-2 rounded-full ${ready ? "animate-pulse bg-success-500" : "bg-accent-400"}`} />
                      </div>
                      <div className="w-full">
                        <p className="font-display text-lg font-bold tracking-[-0.02em] text-ink-900">{o.order_number}</p>
                        {o.server_name && <p className="mt-0.5 w-full truncate text-[10px] font-medium text-ink-400">{o.server_name}</p>}
                      </div>
                      <div className="mt-auto w-full border-t border-ink-100 pt-2.5">
                        <p className="text-[12px] font-bold text-ink-800">{formatMoney(Number(o.total))}</p>
                        <p className={`mt-0.5 text-[10px] ${ready ? "font-semibold text-success-700" : "text-ink-400"}`}>{elapsedLabel(o.created_at)} · {orderStatusLabel(o.status)}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {loadingTables ? (
            <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={28} /></div>
          ) : tables.length === 0 ? (
            <EmptyState
              title={`No ${isHospitality ? "spaces" : "dining tables"}`}
              description={`Add ${spaceLabelPlural} in the ${isHospitality ? "Floor" : "Tables"} tab to start taking orders.`}
              action={<button className="btn-primary" onClick={() => onNavigate ? onNavigate("tables") : loadTables()}>{onNavigate ? `Manage ${spaceLabelPlural}` : "Refresh"}</button>}
            />
          ) : Object.keys(filteredTablesBySection).length === 0 ? (
            <EmptyState
              title={`No ${spaceLabelPlural} match`}
              description="Try a different search or status filter."
              action={<button className="btn-outline" onClick={() => { setTableQuery(""); setTableStatusFilter("all"); }}>Clear filters</button>}
            />
          ) : (
            <div className="space-y-7">
              {Object.entries(filteredTablesBySection).map(([section, sectionTables]) => (
                <div key={section}>
                  <div className="mb-3 flex items-center gap-3">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent-400" />
                    <h3 className="section-label">{section}</h3>
                    <span className="text-[11px] font-medium text-ink-400">{sectionTables.length} {spaceLabelPlural} · {sectionTables.reduce((s, t) => s + t.seats, 0)} {isHospitality ? "guests" : "seats"}</span>
                    <div className="divider" />
                  </div>
                  <div className="grid grid-cols-2 gap-3 animate-stagger sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                    {sectionTables.map((t) => {
                      const order = tableOrders[t.id];
                      const ready = isOrderReady(order?.status);
                      const mins = order ? elapsedMins(order.createdAt) : 0;
                      const isOld = order && mins >= 30 && !ready;
                      const style = STATUS_STYLES[t.status];
                      return (
                        <button key={t.id} onClick={() => openTable(t)}
                          aria-label={`Open ${spaceLabel} ${t.table_number}`}
                          className={`space-card group flex min-h-[152px] flex-col items-start p-4 ${style.card} ${ready ? "border-success-300 ring-1 ring-success-200/60" : ""}`}>
                          <span className={`absolute inset-x-0 top-0 h-[3px] ${ready ? "bg-success-500" : style.bar}`} />
                          <div className="flex w-full items-start justify-between gap-2">
                            <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${style.iconBg} ${style.icon}`}>
                              {isHospitality
                                ? <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 20V9M21 20v-6a3 3 0 0 0-3-3H8v6M3 17h18M7 11V8a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3" /></svg>
                                : <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9h18M5 9v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M9 13h6" /></svg>}
                            </div>
                            <span className={`chip text-[9px] uppercase tracking-[0.07em] ${ready ? "bg-success-50 text-success-700 ring-1 ring-inset ring-success-200" : style.badge}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${ready ? "animate-pulse bg-success-500" : style.dot} ${t.status === "occupied" && !ready ? "animate-pulse" : ""}`} />
                              {ready ? "Ready" : t.status}
                            </span>
                          </div>
                          <div className="mt-3 w-full">
                            <div className="flex items-baseline gap-1.5">
                              <p className="font-display text-2xl font-bold tracking-[-0.04em] text-ink-900">{t.table_number}</p>
                              {isOld && <span className="text-[8px] font-bold uppercase tracking-[0.12em] text-rose-500">Late</span>}
                            </div>
                            <p className="mt-0.5 text-[10px] font-medium text-ink-400">{t.seats} {isHospitality ? "guests" : "seats"}</p>
                          </div>
                          <div className="mt-auto w-full border-t border-ink-100 pt-2.5">
                            {order ? (
                              <div className="flex items-end justify-between gap-2">
                                <div className="min-w-0">
                                  <p className={`truncate text-[12px] font-bold ${ready ? "text-success-700" : isOld ? "text-rose-600" : "text-ink-800"}`}>{formatMoney(order.total)}</p>
                                  <p className={`mt-0.5 truncate text-[9px] ${ready ? "font-semibold text-success-700" : "text-ink-400"}`}>{elapsedLabel(order.createdAt)} · {orderStatusLabel(order.status)}</p>
                                </div>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-accent-500"><path d="m9 18 6-6-6-6" /></svg>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-2">
                                <span className={`text-[9px] font-semibold uppercase tracking-[0.09em] ${t.status === "cleaning" ? "text-secondary-600" : t.status === "reserved" ? "text-accent-600" : "text-ink-400"}`}>{emptyTableHint(t.status)}</span>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-accent-500"><path d="m9 18 6-6-6-6" /></svg>
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {receipt && <ReceiptModal data={receipt} onClose={() => setReceipt(null)} />}
      </div>
    );
  }

  // ── ORDER SCREEN ──
  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={28} /></div>;
  if (error) return <EmptyState title="Could not load menu" description={error} action={<button className="btn-primary" onClick={reload}>Retry</button>} />;

  const sentByCourse = sentItems.length > 0 ? [...sentItems].sort((a, b) => COURSE_ORDER[a.course] - COURSE_ORDER[b.course]) : [];
  const contextLabel = activeTable
    ? activeTable.table_number
    : orderType === "dine_in" ? (isHospitality ? "Front Desk" : "Current order") : serviceLabel(orderType);
  const backLabel = orderType === "dine_in" ? (isHospitality ? "Floor" : "Tables") : "Service";
  const panelTitle = activeTable
    ? `${SpaceLabel} ${activeTable.table_number}`
    : orderType === "dine_in" ? "Current order" : `${serviceLabel(orderType)} order`;

  return (
    <div className="flex h-full flex-col overflow-hidden md:flex-row">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Order header */}
        <div className="page-toolbar">
          <button onClick={requestBack} aria-label={`Back to ${backLabel}`} className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-ink-600 transition hover:bg-ink-100">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
            {backLabel}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip-brand text-xs font-bold">{contextLabel}</span>
            {activeOrder && <span className="chip bg-ink-100 text-xs font-medium text-ink-600">{activeOrder.order_number}</span>}
            {activeOrder && (
              <span className={`chip text-xs font-semibold ${isOrderReady(activeOrder.status) ? "bg-success-50 text-success-700 ring-1 ring-inset ring-success-200" : "bg-accent-50 text-accent-700"}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${isOrderReady(activeOrder.status) ? "animate-pulse bg-success-500" : "bg-accent-500"}`} />
                {orderStatusLabel(activeOrder.status)}
              </span>
            )}
            {activeOrder && (
              <span className="flex items-center gap-1.5 rounded-full bg-ink-100 px-2.5 py-1 text-xs font-medium text-ink-600">
                {elapsedLabel(activeOrder.created_at)}
              </span>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {orderType === "dine_in" ? (
              <label className="flex items-center gap-1.5 text-xs text-ink-600">
                <span>Guests</span>
                <input type="number" min={1} max={20} value={partySize} onChange={(e) => setPartySize(Math.max(1, Number(e.target.value) || 1))} className="input w-16 py-1 text-xs" aria-label="Number of guests" />
              </label>
            ) : (
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={isHospitality ? "Guest name / room details" : "Customer name / phone / address"}
                aria-label="Customer details"
                className="input w-52 py-1 text-xs sm:w-56"
              />
            )}
          </div>
        </div>
        {/* Search + category filter */}
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-ink-200/70 bg-ink-50/40 px-4 py-2.5">
          <div className="relative flex-1 min-w-[140px]">
            <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
            <input className="input py-1.5 pl-9 pr-8 text-sm" placeholder={isHospitality ? "Search menu items or PLU…" : "Search dishes or PLU…"} aria-label="Search menu items" value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-ink-400 transition hover:bg-ink-100 hover:text-ink-700" aria-label="Clear menu search">×</button>
            )}
          </div>
          <div className="flex items-center gap-1 overflow-x-auto">
            {categories.map((c) => (
              <button key={c} onClick={() => setCategory(c)}
                className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-150 ${category === c ? "bg-brand-600 text-white shadow-sm" : "bg-white text-ink-600 border border-ink-200 hover:bg-ink-50"}`}>
                {c === "all" ? "All" : c}
              </button>
            ))}
          </div>
        </div>
        {/* Menu grid */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {filtered.length === 0 ? (
            <EmptyState
              title="No items match"
              description={query ? "Try a different search." : "Add menu items in the Menu tab."}
              action={(query || category !== "all") ? <button className="btn-outline" onClick={() => { setQuery(""); setCategory("all"); }}>Clear filters</button> : undefined}
            />
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 animate-stagger">
              {filtered.map((p) => {
                const qty = cartQtyById[p.id] ?? 0;
                return (
                  <button key={p.id} onClick={() => addToCart(p)}
                    aria-label={`Add ${p.name} to order`}
                    className={`card group relative flex flex-col gap-2.5 p-3 text-left ring-1 ring-inset transition-all duration-200 hover:-translate-y-1 hover:ring-brand-300/60 hover:shadow-card-xl sm:p-3.5 ${qty > 0 ? "ring-brand-300/80" : "ring-ink-200/50"}`}>
                    <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-gradient-to-br from-ink-50 to-ink-100/50 ring-1 ring-inset ring-ink-200/40">
                      {p.image_url ? <img src={p.image_url} alt={p.name} onError={handleImageError} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.05]" /> : (
                        <div className="flex h-full w-full items-center justify-center text-ink-300 transition group-hover:text-brand-400">
                          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 11v11M19 2v20M19 2h-3a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3" /></svg>
                        </div>
                      )}
                      {qty > 0 && (
                        <span className="absolute right-2 top-2 z-10 flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-600 px-1.5 text-[11px] font-bold text-white shadow-card ring-2 ring-white">
                          {qty}
                        </span>
                      )}
                      <div className="absolute inset-0 flex items-end justify-center bg-gradient-to-t from-brand-900/80 to-transparent opacity-0 transition duration-200 group-hover:opacity-100">
                        <span className="mb-2 text-xs font-bold text-white">Add to order</span>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink-900 sm:text-sm">{p.name}</p>
                      {p.description && <p className="mt-0.5 truncate text-[10px] text-ink-400 sm:text-[11px]">{p.description}</p>}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-brand-700">{formatMoney(Number(p.price))}</span>
                      {qty > 0 ? (
                        <span className="chip-brand flex-shrink-0 px-1.5 py-0.5 text-[9px]">{qty} in order</span>
                      ) : (
                        <span className="flex items-center gap-1 text-[9px] text-ink-400">
                          {p.prep_time_mins > 0 && <><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>{p.prep_time_mins}m</>}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Order panel */}
      <aside className="flex max-h-[45vh] flex-col border-t border-ink-200/70 bg-white md:max-h-none md:w-[360px] md:border-l md:border-t-0">
        <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-ink-200/70 px-4 py-3">
          <h2 className="min-w-0 text-sm font-bold text-ink-900">
            {panelTitle}
            <span className="ml-2 font-normal text-ink-400">({totalItemCount} {totalItemCount === 1 ? "item" : "items"})</span>
            {orderType !== "dine_in" && customerName && <span className="block max-w-[220px] truncate text-[10px] font-normal text-ink-400">{customerName}</span>}
            {activeOrder && cart.length > 0 && <span className="block text-[10px] font-normal text-ink-400">New items will be added to this order</span>}
          </h2>
          <div className="flex flex-shrink-0 items-center gap-2">
            {cart.length > 0 && <span className="chip-warning px-2 py-0.5 text-[9px]">Not sent</span>}
            {cart.length > 0 && <button className="text-xs font-medium text-rose-600 transition hover:text-rose-700" onClick={() => setClearConfirmOpen(true)}>Clear all</button>}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {/* Sent items */}
          {sentByCourse.length > 0 && (
            <div className="border-b border-ink-100 bg-ink-50/40">
              <div className="px-4 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-ink-500">Sent items ({sentByCourse.length})</p>
              </div>
              <ul className="divide-y divide-ink-100">
                {sentByCourse.map((item) => (
                  <li key={item.id} className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-ink-700">
                        <span className="font-bold text-brand-600">{item.quantity}×</span> {item.product_name}
                      </span>
                      <span className="ml-auto text-xs font-medium text-ink-500">{formatMoney(Number(item.line_total))}</span>
                    </div>
                    {item.notes && <p className="mt-0.5 text-[10px] italic text-accent-700">"{item.notes}"</p>}
                    <div className="mt-1 flex items-center gap-2">
                      {item.course !== "none" && <span className="text-[9px] capitalize text-ink-400">{item.course}</span>}
                      <span className={`chip text-[8px] ${ITEM_STATUS_BADGE[item.status] ?? ""}`}>{item.status}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {/* Cart items */}
          {cart.length === 0 ? (
            sentByCourse.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center md:py-10">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent-200/60 bg-accent-50/70 text-accent-600">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9h18M5 9v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" /></svg>
                </div>
                <div>
                  <p className="font-display text-sm font-bold text-ink-700">No items yet</p>
                  <p className="mt-0.5 text-[11px] text-ink-400">Tap a menu item to add it to the order</p>
                </div>
              </div>
            )
          ) : (
            <ul className="divide-y divide-ink-100">
              {cart.map((l, idx) => (
                <li key={`${l.item.id}-${l.notes}-${idx}`} className="px-3 py-2.5 sm:px-4 sm:py-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">{l.item.name}</p>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-none text-ink-400">
                        <span className="flex-shrink-0 tabular-nums">{formatMoney(Number(l.item.price))}</span>
                        <span className="h-0.5 w-0.5 flex-shrink-0 rounded-full bg-ink-300" />
                        <span className="truncate">{vatLabel(l.item.vat_cat)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 rounded-lg border border-ink-200 bg-white">
                      <button onClick={() => setQty(l.item.id, l.notes, l.qty - 1)} className="px-2.5 py-1 text-ink-500 transition hover:bg-ink-100 rounded-l-lg" aria-label="Decrease">−</button>
                      <input type="number" min={1} value={l.qty} onChange={(e) => { const n = parseInt(e.target.value, 10); setQty(l.item.id, l.notes, Number.isFinite(n) && n > 0 ? n : 1); }} onFocus={(e) => e.target.select()} className="w-10 border-0 bg-transparent p-0 text-center text-sm font-bold text-ink-900 outline-none focus:ring-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                      <button onClick={() => setQty(l.item.id, l.notes, l.qty + 1)} className="px-2.5 py-1 text-ink-500 transition hover:bg-ink-100 rounded-r-lg" aria-label="Increase">+</button>
                    </div>
                    <div className="w-16 text-right text-sm font-bold text-ink-900 sm:w-20">{formatMoney(lineNet(Number(l.item.price), l.qty))}</div>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <select value={l.course} onChange={(e) => setCourse(l.item.id, l.notes, e.target.value as OrderCourse)} className="input flex-shrink-0 py-0.5 text-[10px]">
                      {COURSES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                    <input value={l.notes} onChange={(e) => setNotes(l.item.id, l.notes, e.target.value)} placeholder="Notes for kitchen…" className="input flex-1 py-0.5 text-[10px]" />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {/* Totals + actions */}
        <div className="flex-shrink-0 border-t border-ink-200/70 bg-[#fbf9f4] p-3 sm:p-4">
          <div className={`${summaryOpen ? "block" : "hidden"} md:block`}>
            {orderType === "dine_in" && (
              <div className="mb-2 flex items-center justify-between">
                <label className="text-xs font-medium text-ink-600">Service charge</label>
                <div className="flex items-center gap-1">
                  {[0, 10, 15].map((pct) => (
                    <button key={pct} onClick={() => setServiceChargePct(pct)} className={`rounded-full px-2.5 py-1 text-[10px] font-medium transition-all ${serviceChargePct === pct ? "bg-brand-600 text-white shadow-sm" : "bg-white text-ink-600 border border-ink-200"}`}>{pct}%</button>
                  ))}
                </div>
              </div>
            )}
            {sentItems.length > 0 && <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-400">Sent items</span><span className="text-xs text-ink-500">{formatMoney(totals.sentSubtotal)}</span></div>}
            {cart.length > 0 && <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-500">New items</span><span className="text-xs font-medium text-ink-700">{formatMoney(totals.newItemsGross)}</span></div>}
            <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-500">Subtotal</span><span className="text-xs font-medium text-ink-700">{formatMoney(totals.gross)}</span></div>
            {totals.serviceCharge > 0 && <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-500">Service charge</span><span className="text-xs font-medium text-ink-700">{formatMoney(totals.serviceCharge)}</span></div>}
            <div className="flex items-center justify-between py-0.5"><span className="text-xs text-ink-400">VAT</span><span className="text-xs text-ink-500">{formatMoney(totals.tax)}</span></div>
            <div className="my-2.5 border-t border-dashed border-ink-200" />
          </div>
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setSummaryOpen((v) => !v)} className="flex items-center gap-1.5 text-sm font-bold text-ink-700 md:pointer-events-none">
              Total
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={`text-ink-400 transition-transform md:hidden ${summaryOpen ? "rotate-180" : ""}`}><path d="m6 9 6 6 6-6" /></svg>
            </button>
            <span className="font-display text-xl font-extrabold tracking-[-0.03em] text-ink-900">{formatMoney(totals.total)}</span>
          </div>
          <div className="mt-3 flex gap-2">
            <button className="btn flex-1 border border-ink-200 bg-white py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-ink-50 hover:shadow-sm" disabled={cart.length === 0 || sendingToKitchen} onClick={sendToKitchen} aria-label={activeOrder ? "Send new items to kitchen" : "Send order to kitchen"}>
              {sendingToKitchen ? <><Spinner size={16} /> Sending…</> : activeOrder ? `Send new items${unsentItemCount > 0 ? ` (${unsentItemCount})` : ""}` : "Send to Kitchen"}
            </button>
            <button className="btn-primary flex-1 py-2.5 text-sm font-bold" disabled={cart.length === 0 && !activeOrder} onClick={() => setCheckoutOpen(true)} aria-label={`Charge ${formatMoney(totals.total)}`}>
              Charge {formatMoney(totals.total)}
            </button>
          </div>
        </div>
      </aside>

      <CheckoutModal open={checkoutOpen} onClose={() => setCheckoutOpen(false)} total={totals.total} onComplete={completeSale} />
      {clearConfirmOpen && (
        <Modal open onClose={() => setClearConfirmOpen(false)} title="Clear unsaved items?" size="sm">
          <p className="text-sm text-ink-700">
            Remove all <span className="font-semibold text-ink-900">{unsentItemCount} unsaved {unsentItemCount === 1 ? "item" : "items"}</span> from this order?
          </p>
          {sentItems.length > 0 && <p className="mt-1 text-xs text-ink-400">Items already sent to the kitchen will stay on the order.</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setClearConfirmOpen(false)}>Keep items</button>
            <button className="btn-danger" onClick={() => { clearCart(); setClearConfirmOpen(false); }}>Clear items</button>
          </div>
        </Modal>
      )}
      {leaveConfirmOpen && (
        <Modal open onClose={() => setLeaveConfirmOpen(false)} title="Discard unsaved items?" size="sm">
          <p className="text-sm text-ink-700">
            You have <span className="font-semibold text-ink-900">{unsentItemCount} unsaved {unsentItemCount === 1 ? "item" : "items"}</span> that {unsentItemCount === 1 ? "has" : "have"} not been sent to the kitchen.
          </p>
          {activeOrder && <p className="mt-1 text-xs text-ink-400">Order {activeOrder.order_number} will stay open so you can continue it later.</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setLeaveConfirmOpen(false)}>Keep editing</button>
            <button className="btn-danger" onClick={backToTables}>Discard & go back</button>
          </div>
        </Modal>
      )}
      {receipt && <ReceiptModal data={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

const ITEM_STATUS_BADGE: Record<string, string> = {
  pending: "bg-warning-100 text-warning-700",
  preparing: "bg-secondary-100 text-secondary-700",
  ready: "bg-success-100 text-success-700",
  served: "bg-ink-100 text-ink-500",
  cancelled: "bg-error-100 text-error-700",
};

type PaymentWaitOutcome = "success" | "failed" | "timeout";

async function waitForMmConfirmation(reference: string): Promise<PaymentWaitOutcome> {
  for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 3000)); const status = await pollPaymentStatus(reference); if (!status) continue; if (status.status === "success") return "success"; if (status.status === "failed" || status.status === "cancelled" || status.status === "timedout") return "failed"; }
  return "timeout";
}

async function waitForManualConfirmation(reference: string): Promise<PaymentWaitOutcome> {
  for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 2000)); const status = await pollPaymentStatus(reference); if (!status) continue; if (status.status === "success") return "success"; if (status.status === "cancelled" || status.status === "failed" || status.status === "timedout") return "failed"; }
  return "timeout";
}

type CheckoutState = "form" | "pushing" | "waiting" | "done";

function CheckoutModal({ open, onClose, total, onComplete }: { open: boolean; onClose: () => void; total: number; onComplete: (method: string, tendered: number, mmRef?: { provider: MmProvider; msisdn: string; reference: string; manual: boolean }) => void; }) {
  const [method, setMethod] = useState("cash");
  const [tendered, setTendered] = useState("");
  const [provider, setProvider] = useState<MmProvider>("mtn");
  const [msisdn, setMsisdn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<CheckoutState>("form");
  const [manualMode, setManualMode] = useState<boolean | null>(null);
  const [businessMsisdn, setBusinessMsisdn] = useState<string | null>(null);
  const [pendingRef, setPendingRef] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setMethod("cash"); setTendered(total.toFixed(2)); setMsisdn(""); setError(null); setState("form"); setManualMode(null); setBusinessMsisdn(null); setPendingRef(null); getMmConfig().then((cfg) => { if (cfg) setManualMode(cfg.manual_mode); }).catch(() => setManualMode(true)); }
  }, [open, total]);

  const change = (() => { const t = parseFloat(tendered) || 0; return t > total ? t - total : 0; })();
  const quickCash = [total, Math.ceil(total / 10) * 10, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100];

  const submit = async () => {
    if (method === "mobile_money") {
      if (!msisdn.trim()) { setError("Enter the customer's phone number"); return; }
      setError(null); setState("pushing");
      const reference = crypto.randomUUID();
      const result = await requestPayment({ provider, msisdn, amount: total, reference });
      if (!result.ok) { setState("form"); setError(result.error ?? "Failed to send payment request"); return; }
      if (result.manual) { setBusinessMsisdn(result.business_msisdn ?? null); setPendingRef(result.reference ?? reference); }
      setState("waiting");
      onComplete("mobile_money", total, { provider, msisdn, reference: result.reference ?? reference, manual: result.manual ?? false });
    } else { onComplete(method, parseFloat(tendered) || total); }
  };

  const handleManualConfirm = async () => { if (!pendingRef) return; const res = await confirmPayment(pendingRef); if (!res.ok) setError(res.error ?? "Failed to confirm payment"); };
  const handleManualCancel = async () => { if (!pendingRef) return; await cancelPayment(pendingRef); onClose(); };

  const isBusy = state === "pushing" || state === "waiting";
  const cashDisabled = method === "cash" && (parseFloat(tendered) || 0) < total;
  const mmDisabled = method === "mobile_money" && !msisdn.trim();

  return (
    <Modal open={open} onClose={() => !isBusy && onClose()} title="Settle Order" size="sm">
      {state === "waiting" ? (
        <WaitingScreen provider={provider} msisdn={msisdn} total={total} manual={manualMode ?? false} businessMsisdn={businessMsisdn} onConfirm={handleManualConfirm} onCancel={handleManualCancel} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl bg-gradient-to-br from-brand-50 to-brand-100/50 p-4">
            <p className="text-xs font-medium text-brand-600">Amount due</p>
            <p className="text-3xl font-extrabold text-ink-900">{formatMoney(total)}</p>
          </div>
          <div>
            <span className="label">Payment method</span>
            <div className="grid grid-cols-3 gap-2">
              {(["cash", "card", "mobile_money"] as const).map((m) => (
                <button key={m} onClick={() => setMethod(m)} className={`rounded-lg py-2.5 text-sm font-semibold transition-all ${method === m ? "bg-brand-600 text-white shadow-sm shadow-brand-200" : "bg-white border border-ink-200 text-ink-700 hover:bg-ink-50"}`}>
                  {m === "mobile_money" ? "Mobile" : m[0].toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </div>
          {method === "cash" && (
            <div>
              <span className="label">Amount tendered</span>
              <input className="input" type="number" step="0.01" value={tendered} onChange={(e) => setTendered(e.target.value)} />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Array.from(new Set(quickCash.map((n) => Number(n.toFixed(2))))).map((n) => (
                  <button key={n} onClick={() => setTendered(n.toFixed(2))} className="chip border border-ink-200 bg-white text-ink-700 transition hover:bg-ink-50">{formatMoney(n)}</button>
                ))}
              </div>
              {change > 0 && <p className="mt-2 text-sm text-ink-600">Change due: <span className="font-bold text-brand-700">{formatMoney(change)}</span></p>}
            </div>
          )}
          {method === "mobile_money" && (
            <div className="space-y-3">
              <div>
                <span className="label">Network provider</span>
                <div className="grid grid-cols-3 gap-2">
                  {([["mtn", "MTN"], ["airtel", "Airtel"], ["zamtel", "Zamtel"]] as const).map(([p, label]) => (
                    <button key={p} onClick={() => setProvider(p)} className={`rounded-lg py-2.5 text-sm font-semibold transition-all ${provider === p ? "bg-brand-600 text-white shadow-sm" : "bg-white border border-ink-200 text-ink-700 hover:bg-ink-50"}`}>{label}</button>
                  ))}
                </div>
              </div>
              <div>
                <span className="label">Customer phone number</span>
                <input className="input" placeholder="e.g. 0971234567" value={msisdn} onChange={(e) => setMsisdn(e.target.value)} inputMode="tel" />
                <p className="mt-1 text-xs text-ink-400">{manualMode ? "The customer will send money to your business number. You confirm when it arrives." : "A USSD prompt will be sent to this number for the customer to approve."}</p>
              </div>
              {error && <p className="text-sm text-error-600">{error}</p>}
            </div>
          )}
          <button className="btn-primary w-full py-3 text-base font-bold" disabled={isBusy || cashDisabled || mmDisabled} onClick={submit}>
            {state === "pushing" ? <><Spinner size={18} /> Sending request…</> : method === "mobile_money" ? (manualMode ? "Request payment" : "Send USSD & charge") : "Confirm & fiscalise"}
          </button>
        </div>
      )}
    </Modal>
  );
}

function WaitingScreen({ provider, msisdn, total, manual, businessMsisdn, onConfirm, onCancel }: { provider: MmProvider; msisdn: string; total: number; manual: boolean; businessMsisdn: string | null; onConfirm: () => void; onCancel: () => void; }) {
  const providerLabel = provider === "mtn" ? "MTN MoMo" : provider === "airtel" ? "Airtel Money" : "Zamtel Kwacha";
  return (
    <div className="flex flex-col items-center gap-4 py-6 text-center">
      <div className="relative flex h-16 w-16 items-center justify-center">
        <div className="absolute inset-0 animate-spin rounded-full border-4 border-brand-100 border-t-brand-500" />
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand-600"><path d="M12 18h.01M8 6h4a2 2 0 1 1 0 4H8m0 0 2 12M8 6 7 18" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </div>
      <div>
        <p className="text-base font-bold text-ink-900">{manual ? "Waiting for your confirmation" : "Waiting for confirmation"}</p>
        {manual ? (
          <>
            <p className="mt-2 text-sm text-ink-600">Ask the customer to send <span className="font-bold text-ink-900">{formatMoney(total)}</span> to:</p>
            {businessMsisdn ? (
              <div className="mt-2 rounded-xl bg-brand-50 px-4 py-2.5">
                <p className="text-lg font-extrabold text-brand-700">{businessMsisdn}</p>
                <p className="text-xs text-ink-500">{providerLabel} business number</p>
              </div>
            ) : <p className="mt-2 text-sm text-error-600">No business number set. Add one in Settings.</p>}
            <p className="mt-3 text-xs text-ink-400">Customer: {msisdn}</p>
            <p className="mt-2 text-xs text-ink-500">Once you receive the money on your phone, tap "Confirm received".</p>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-ink-500">{providerLabel} USSD prompt sent to <span className="font-medium text-ink-700">{msisdn}</span></p>
            <p className="mt-1 text-sm text-ink-500">Amount: {formatMoney(total)}</p>
            <p className="mt-3 text-xs text-ink-400">Ask the customer to enter their PIN on their phone to confirm the payment.</p>
          </>
        )}
      </div>
      {manual ? (
        <div className="flex w-full gap-2">
          <button onClick={onCancel} className="btn flex-1 border border-ink-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition hover:bg-ink-50">Cancel</button>
          <button onClick={onConfirm} className="btn-primary flex-1 py-2.5 text-sm font-bold">Confirm received</button>
        </div>
      ) : (
        <button onClick={onCancel} className="btn w-full border border-ink-200 bg-white py-2.5 text-sm font-medium text-ink-600 transition hover:bg-ink-50">Cancel payment</button>
      )}
    </div>
  );
}

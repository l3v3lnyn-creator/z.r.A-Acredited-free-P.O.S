import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { getActiveStoreId } from "../lib/activeStore";
import { newId } from "../lib/db";
import {
  queueMenuCategoryDelete,
  queueMenuCategorySave,
  queueMenuItemDelete,
  queueMenuItemSave,
  readMenu,
} from "../lib/repo/catalog";
import type { VatCategory, MenuCategory, MenuItem, OrderCourse } from "../lib/types";
import { formatMoney, vatLabel } from "../lib/money";
import { useMenu } from "../hooks/useMenu";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { handleImageError } from "../lib/images";
import {
  downloadXlsx,
  hasSpreadsheetColumn,
  mapSpreadsheetRows,
  normalizeOrderCourse,
  normalizeVatCategory,
  parseSpreadsheetBoolean,
  parseSpreadsheetInteger,
  parseSpreadsheetNumber,
  readSpreadsheet,
  type SpreadsheetRow,
} from "../lib/spreadsheet";
import type { Toasts } from "../hooks/useToasts";

const VAT_CATEGORIES: VatCategory[] = ["STANDARD_RATED", "ZERO_RATED", "EXEMPT", "NOT_TAXABLE"];
const COURSES: { value: OrderCourse; label: string }[] = [
  { value: "none", label: "No course" }, { value: "starter", label: "Starter" },
  { value: "main", label: "Main" }, { value: "side", label: "Side" },
  { value: "dessert", label: "Dessert" }, { value: "drinks", label: "Drinks" },
];

const MENU_SHEET_COLUMNS = [
  "Item Name", "PLU", "Description", "Category", "VAT Category", "Price", "Cost Price",
  "Prep Time (mins)", "Course", "Allergens", "Calories", "Available", "Sort Order", "Barcode",
];

const MENU_COLUMN_ALIASES: Record<string, string> = {
  name: "name", item: "name", item_name: "name", menu_item: "name", dish: "name", product: "name", product_name: "name",
  plu: "plu", code: "plu", item_code: "plu", sku: "plu", menu_code: "plu",
  description: "description", desc: "description", details: "description", item_description: "description",
  price: "price", selling_price: "price", selling_incl: "price", amount: "price", unit_price: "price", menu_price: "price",
  cost_price: "cost_price", cost: "cost_price", unit_cost: "cost_price", buying_price: "cost_price",
  category: "category", category_name: "category", cat: "category", group: "category", section: "category",
  menu_category: "category", department: "category",
  vat_cat: "vat_cat", vat_category: "vat_cat", vat: "vat_cat", tax: "vat_cat", tax_category: "vat_cat",
  prep_time_mins: "prep_time_mins", prep_time: "prep_time_mins", prep_minutes: "prep_time_mins", prep_mins: "prep_time_mins",
  preparation_time: "prep_time_mins",
  default_course: "default_course", course: "default_course", menu_course: "default_course",
  allergens: "allergens", allergen: "allergens", allergy_info: "allergens",
  calories: "calories", kcal: "calories", energy: "calories",
  is_available: "is_available", available: "is_available", availability: "is_available", is_active: "is_available",
  active: "is_available", status: "is_available",
  sort_order: "sort_order", sort: "sort_order", order: "sort_order", display_order: "sort_order", position: "sort_order",
  barcode: "barcode", bar_code: "barcode", gtin: "barcode", ean: "barcode", upc: "barcode",
};

export function MenuView({ toasts }: { toasts: Toasts }) {
  const { locationId } = useActiveLocation();
  const { categories, items, loading, error, reload } = useMenu(locationId);
  const [query, setQuery] = useState("");
  const [activeCat, setActiveCat] = useState<string>("all");
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [creatingCat, setCreatingCat] = useState(false);
  const [editingCat, setEditingCat] = useState<MenuCategory | null>(null);
  const [deleting, setDeleting] = useState<MenuItem | null>(null);
  const [deletingCat, setDeletingCat] = useState<MenuCategory | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (activeCat !== "all" && i.category_id !== activeCat) return false;
      if (!q) return true;
      return i.name.toLowerCase().includes(q) || i.plu.toLowerCase().includes(q) || (i.description && i.description.toLowerCase().includes(q));
    });
  }, [items, query, activeCat]);

  const itemsByCategory = useMemo(() => {
    const map: Record<string, MenuItem[]> = {};
    for (const i of filtered) { const key = i.category_id ?? "uncat"; if (!map[key]) map[key] = []; map[key].push(i); }
    return map;
  }, [filtered]);

  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar">
        <div>
          <p className="eyebrow">Menu · Offering</p>
          <h2 className="mt-0.5 font-display text-xl font-bold tracking-[-0.03em] text-ink-900">Menu</h2>
          <p className="mt-0.5 text-[11px] font-medium text-ink-500">{items.length} items · {categories.length} categories</p>
        </div>
        <div className="ml-auto flex flex-1 flex-wrap items-center gap-2 sm:flex-none">
          <input className="input sm:w-44" placeholder="Search menu…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn-ghost whitespace-nowrap text-xs" onClick={downloadMenuTemplate} title="Download an Excel import template">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M8 13h2v4H8z" /><path d="M12 11h2v6h-2z" /><path d="M16 15h2v2h-2z" /></svg>
            Template
          </button>
          <button className="btn-outline whitespace-nowrap text-xs" onClick={() => exportMenu(filtered, categories)} disabled={filtered.length === 0} title="Export current menu to Excel">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M7 10l5 5 5-5" /><path d="M12 15V3" /></svg>
            Export
          </button>
          <button className="btn-outline whitespace-nowrap text-xs" onClick={() => setImporting(true)} title="Import menu items from Excel or CSV">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5" /><path d="M12 3v12" /></svg>
            Import
          </button>
          <button className="btn-outline whitespace-nowrap text-xs" onClick={() => setCreatingCat(true)}>+ Category</button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setCreating(true)}>+ New Item</button>
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center gap-1.5 overflow-x-auto border-b border-ink-200/70 bg-ink-50/40 px-4 py-2.5">
        <button onClick={() => setActiveCat("all")} className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-all ${activeCat === "all" ? "bg-brand-600 text-white shadow-sm" : "bg-white text-ink-600 border border-ink-200 hover:bg-ink-50"}`}>
          All ({items.length})
        </button>
        {categories.map((c) => {
          const count = items.filter((i) => i.category_id === c.id).length;
          return (
            <button key={c.id} onClick={() => setActiveCat(c.id)} className={`flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-all ${activeCat === c.id ? "bg-brand-600 text-white shadow-sm" : "bg-white text-ink-600 border border-ink-200 hover:bg-ink-50"}`}>
              {c.name} ({count})
            </button>
          );
        })}
      </div>

      {error ? (
        <EmptyState title="Could not load menu" description={error} action={<button className="btn-primary" onClick={reload}>Retry</button>} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No menu items" description="Create your first dish or drink to start taking orders." action={<button className="btn-primary" onClick={() => setCreating(true)}>+ New Item</button>} />
      ) : (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="space-y-6">
            {categories
              .filter((c) => activeCat === "all" || c.id === activeCat)
              .filter((c) => (itemsByCategory[c.id]?.length ?? 0) > 0)
              .map((cat) => (
                <div key={cat.id}>
                  <div className="mb-3 flex items-center gap-3">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent-400" />
                    <h3 className="section-label">{cat.name}</h3>
                    <span className="text-[11px] font-medium text-ink-400">{itemsByCategory[cat.id]?.length ?? 0}</span>
                    <button className="text-[10px] font-semibold text-ink-400 transition hover:text-brand-700" onClick={() => setEditingCat(cat)}>Edit</button>
                    <div className="divider" />
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 animate-stagger">
                    {itemsByCategory[cat.id]?.map((item) => (
                      <div key={item.id} className={`card group relative flex flex-col gap-2.5 rounded-2xl p-3.5 ${!item.is_available ? "opacity-50" : ""}`}>
                        {!item.is_available && <span className="absolute right-2.5 top-2.5 chip-error text-[9px] font-bold">86'd</span>}
                        <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-gradient-to-br from-ink-50 to-ink-100/40 ring-1 ring-inset ring-ink-200/40">
                          {item.image_url ? <img src={item.image_url} alt={item.name} onError={handleImageError} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" /> : (
                            <div className="flex h-full w-full items-center justify-center text-ink-300 transition group-hover:text-brand-400">
                              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 11v11M19 2v20M19 2h-3a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3" /></svg>
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-ink-900">{item.name}</p>
                          {item.description && <p className="mt-0.5 truncate text-[10px] text-ink-400">{item.description}</p>}
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-extrabold text-brand-700">{formatMoney(Number(item.price))}</span>
                          {item.prep_time_mins > 0 && <span className="flex items-center gap-0.5 text-[9px] text-ink-400"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>{item.prep_time_mins}m</span>}
                        </div>
                        <div className="flex items-center gap-1">
                          <button className="btn-ghost flex-1 text-[10px]" onClick={() => setEditing(item)}>Edit</button>
                          <button className="btn-ghost text-[10px] text-ink-400" onClick={() => toggleAvailable(item, toasts, reload)} title={item.is_available ? "Make unavailable" : "Make available"}>
                            {item.is_available ? "Available" : "Hidden"}
                          </button>
                          <button className="btn-ghost text-[10px] text-rose-600" onClick={() => setDeleting(item)}>Delete</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            {(itemsByCategory["uncat"]?.length ?? 0) > 0 && activeCat === "all" && (
              <div>
                <div className="mb-3 flex items-center gap-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink-400">Uncategorized</h3>
                  <span className="text-[11px] text-ink-400">({itemsByCategory["uncat"]?.length ?? 0})</span>
                  <div className="divider" />
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {itemsByCategory["uncat"]?.map((item) => (
                    <div key={item.id} className={`card flex flex-col gap-2.5 rounded-2xl p-3.5 ${!item.is_available ? "opacity-50" : ""}`}>
                      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-gradient-to-br from-ink-50 to-ink-100/40 ring-1 ring-inset ring-ink-200/40">
                        {item.image_url ? <img src={item.image_url} alt={item.name} onError={handleImageError} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-ink-300"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 11v11M19 2v20M19 2h-3a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3h3" /></svg></div>}
                      </div>
                      <div className="min-w-0"><p className="truncate text-sm font-bold text-ink-900">{item.name}</p></div>
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-brand-700">{formatMoney(Number(item.price))}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button className="btn-ghost flex-1 text-[10px]" onClick={() => setEditing(item)}>Edit</button>
                        <button className="btn-ghost text-[10px] text-rose-600" onClick={() => setDeleting(item)}>Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {creating && <MenuItemForm categories={categories} locationId={locationId} toasts={toasts} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
      {editing && <MenuItemForm categories={categories} locationId={locationId} item={editing} toasts={toasts} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {importing && <ImportMenuModal items={items} categories={categories} locationId={locationId} toasts={toasts} onClose={() => setImporting(false)} onImported={reload} onSaved={() => { setImporting(false); reload(); }} />}
      {creatingCat && <CategoryForm locationId={locationId} toasts={toasts} onClose={() => setCreatingCat(false)} onSaved={() => { setCreatingCat(false); reload(); }} />}
      {editingCat && <CategoryForm category={editingCat} locationId={locationId} toasts={toasts} onClose={() => setEditingCat(null)} onSaved={() => { setEditingCat(null); reload(); }} />}
      {deleting && <DeleteItemConfirm item={deleting} toasts={toasts} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); reload(); }} />}
      {deletingCat && <DeleteCategoryConfirm category={deletingCat} toasts={toasts} onClose={() => setDeletingCat(null)} onDeleted={() => { setDeletingCat(null); reload(); }} />}
    </div>
  );
}

async function toggleAvailable(item: MenuItem, toasts: Toasts, reload: () => void) {
  const storeId = getActiveStoreId();
  if (!storeId) { toasts.error("No active store"); return; }
  await queueMenuItemSave(storeId, { id: item.id, is_available: !item.is_available });
  toasts.success(item.is_available ? `${item.name} hidden from menu` : `${item.name} made available`);
  reload();
}

async function exportMenu(items: MenuItem[], categories: MenuCategory[]) {
  if (items.length === 0) return;
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const rows = items.map((item) => ({
    "Item Name": item.name,
    "PLU": item.plu,
    "Description": item.description ?? "",
    "Category": item.category_id ? categoryNames.get(item.category_id) ?? "" : "",
    "VAT Category": item.vat_cat,
    "Price": item.price,
    "Cost Price": item.cost_price,
    "Prep Time (mins)": item.prep_time_mins,
    "Course": item.default_course,
    "Allergens": item.allergens ?? "",
    "Calories": item.calories ?? "",
    "Available": item.is_available ? "Yes" : "No",
    "Sort Order": item.sort_order,
    "Barcode": item.bar_code ?? "",
  }));

  await downloadXlsx(
    `menu-export-${new Date().toISOString().slice(0, 10)}.xlsx`,
    "Menu Items",
    rows,
    MENU_SHEET_COLUMNS,
  );
}

async function downloadMenuTemplate() {
  const samples = [
    {
      "Item Name": "Chicken Wings", "PLU": "ST001", "Description": "Six wings with peri-peri dip",
      "Category": "Starters", "VAT Category": "STANDARD_RATED", "Price": 65, "Cost Price": 32,
      "Prep Time (mins)": 15, "Course": "starter", "Allergens": "dairy", "Calories": 480,
      "Available": "Yes", "Sort Order": 1, "Barcode": "",
    },
    {
      "Item Name": "Grilled Chicken", "PLU": "MN001", "Description": "Char-grilled chicken with chips and salad",
      "Category": "Mains", "VAT Category": "STANDARD_RATED", "Price": 120, "Cost Price": 55,
      "Prep Time (mins)": 25, "Course": "main", "Allergens": "", "Calories": 780,
      "Available": "Yes", "Sort Order": 2, "Barcode": "",
    },
    {
      "Item Name": "Fresh Orange Juice", "PLU": "DR001", "Description": "Freshly squeezed orange juice",
      "Category": "Drinks", "VAT Category": "STANDARD_RATED", "Price": 25, "Cost Price": 8,
      "Prep Time (mins)": 5, "Course": "drinks", "Allergens": "", "Calories": 120,
      "Available": "Yes", "Sort Order": 3, "Barcode": "",
    },
  ];
  await downloadXlsx("menu-import-template.xlsx", "Menu Items", samples, MENU_SHEET_COLUMNS);
}

function createAutoPlu(name: string, used: Set<string>): string {
  const base = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 12) || "ITEM";

  let candidate = `AUTO-${base}`;
  let suffix = 1;
  while (used.has(candidate)) {
    suffix++;
    candidate = `AUTO-${base}-${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

function ImportMenuModal({ items, categories, locationId, toasts, onClose, onSaved, onImported }: {
  items: MenuItem[]; categories: MenuCategory[]; locationId: string | "all";
  toasts: Toasts; onClose: () => void; onSaved: () => void; onImported: () => void;
}) {
  const [preview, setPreview] = useState<SpreadsheetRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ created: number; updated: number; failed: number; errors: string[] } | null>(null);

  const handleFile = async (file: File) => {
    setFileName(file.name);
    setResult(null);
    try {
      const rows = mapSpreadsheetRows(await readSpreadsheet(file), MENU_COLUMN_ALIASES);
      setPreview(rows);
      if (rows.length === 0) toasts.error("No data rows found in the file");
    } catch {
      setPreview([]);
      toasts.error("Could not read the file. Please use an Excel or CSV template.");
    }
  };

  const doImport = async () => {
    if (preview.length === 0) { toasts.error("No data to import"); return; }

    setImporting(true);
    setResult(null);
    let created = 0;
    let updated = 0;
    let failed = 0;
    const errors: string[] = [];
    const targetLocationId = locationId && locationId !== "all" ? locationId : null;
    const storeId = getActiveStoreId();
    if (!storeId) { setImporting(false); toasts.error("No active store"); return; }

    const plus = [...new Set(preview.map((row) => row.plu?.trim()).filter((plu): plu is string => Boolean(plu)))];

    // Match against the whole local catalogue, not just the filtered view, so
    // an import updates the same row the cashier already has offline.
    const allLocal = await readMenu(storeId);
    const existingItems = allLocal.items;

    const existingByPlu = new Map<string, MenuItem>();
    const existingByName = new Map<string, MenuItem>();
    const rememberItem = (item: MenuItem) => {
      if (item.plu) {
        const current = existingByPlu.get(item.plu);
        if (!current || (targetLocationId && item.location_id === targetLocationId && current.location_id !== targetLocationId)) {
          existingByPlu.set(item.plu, item);
        }
      }
      const nameKey = item.name.trim().toLowerCase();
      const currentName = existingByName.get(nameKey);
      if (!currentName || (targetLocationId && item.location_id === targetLocationId && currentName.location_id !== targetLocationId)) {
        existingByName.set(nameKey, item);
      }
    };

    for (const item of items) rememberItem(item);
    for (const item of existingItems) rememberItem(item);
    const usedPlus = new Set(existingByPlu.keys());
    for (const plu of plus) usedPlus.add(plu);

    const categoryIds = new Map(allLocal.categories.map((category) => [category.name.trim().toLowerCase(), category.id]));
    const missingCategories = new Map<string, string>();
    for (const row of preview) {
      if (!hasSpreadsheetColumn(row, "category")) continue;
      const name = row.category?.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!categoryIds.has(key) && !missingCategories.has(key)) missingCategories.set(key, name);
    }

    if (missingCategories.size > 0) {
      let nextSortOrder = Math.max(0, ...allLocal.categories.map((category) => category.sort_order)) + 1;
      for (const name of missingCategories.values()) {
        const id = newId();
        await queueMenuCategorySave(storeId, {
          id,
          name,
          sort_order: nextSortOrder++,
          is_active: true,
          location_id: targetLocationId,
        });
        categoryIds.set(name.trim().toLowerCase(), id);
      }
    }

    for (let index = 0; index < preview.length; index++) {
      const row = preview[index];
      const rowNumber = index + 2;
      const providedPlu = row.plu?.trim();
      const pluMatch = providedPlu ? existingByPlu.get(providedPlu) : undefined;
      const name = row.name?.trim() || pluMatch?.name?.trim();

      if (!name) {
        failed++;
        errors.push(`Row ${rowNumber}: item name is required`);
        continue;
      }

      const nameMatch = pluMatch ? undefined : existingByName.get(name.toLowerCase());
      const existing = pluMatch ?? nameMatch;
      const plu = providedPlu || existing?.plu || createAutoPlu(name, usedPlus);

      let categoryId = existing?.category_id ?? null;
      if (hasSpreadsheetColumn(row, "category")) {
        const categoryName = row.category?.trim();
        categoryId = categoryName ? categoryIds.get(categoryName.toLowerCase()) ?? null : null;
      }

      const calories = hasSpreadsheetColumn(row, "calories")
        ? (row.calories?.trim() ? parseSpreadsheetInteger(row.calories, existing?.calories ?? 0) : existing?.calories ?? null)
        : existing?.calories ?? null;

      const payload = {
        name,
        plu,
        description: hasSpreadsheetColumn(row, "description") ? row.description?.trim() || null : existing?.description ?? null,
        price: parseSpreadsheetNumber(row.price, Number(existing?.price ?? 0)),
        cost_price: parseSpreadsheetNumber(row.cost_price, Number(existing?.cost_price ?? 0)),
        category_id: categoryId,
        vat_cat: normalizeVatCategory(row.vat_cat, existing?.vat_cat ?? "STANDARD_RATED"),
        prep_time_mins: parseSpreadsheetInteger(row.prep_time_mins, Number(existing?.prep_time_mins ?? 0)),
        default_course: normalizeOrderCourse(row.default_course, existing?.default_course ?? "none"),
        allergens: hasSpreadsheetColumn(row, "allergens") ? row.allergens?.trim() || null : existing?.allergens ?? null,
        calories,
        is_available: parseSpreadsheetBoolean(row.is_available, existing?.is_available ?? true),
        sort_order: parseSpreadsheetInteger(row.sort_order, existing?.sort_order ?? index + 1),
        bar_code: hasSpreadsheetColumn(row, "barcode") ? row.barcode?.trim() || null : existing?.bar_code ?? null,
        location_id: existing?.location_id ?? targetLocationId,
        updated_at: new Date().toISOString(),
      };

      if (existing) {
        try {
          await queueMenuItemSave(storeId, { ...payload, id: existing.id });
          updated++;
          const savedItem = { ...existing, ...payload };
          existingByName.set(name.toLowerCase(), savedItem);
          if (plu) existingByPlu.set(plu, savedItem);
        } catch (err) {
          failed++;
          errors.push(`${name}: ${err instanceof Error ? err.message : "Could not save"}`);
        }
      } else {
        try {
          const id = newId();
          const saved = await queueMenuItemSave(storeId, { ...payload, id });
          created++;
          existingByName.set(name.toLowerCase(), saved);
          if (saved.plu) existingByPlu.set(saved.plu, saved);
        } catch (err) {
          failed++;
          errors.push(`${name}: ${err instanceof Error ? err.message : "Could not save"}`);
        }
      }
    }

    setImporting(false);
    setResult({ created, updated, failed, errors });

    if (failed === 0) {
      toasts.success(`${created} new, ${updated} updated`);
      setTimeout(onSaved, 1200);
    } else {
      onImported();
      toasts.error(`${created} new, ${updated} updated, ${failed} failed`);
    }
  };

  return (
    <Modal open onClose={onClose} title="Import menu items" size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="btn-primary cursor-pointer text-xs">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5" /><path d="M12 3v12" /></svg>
            Choose Excel or CSV
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.currentTarget.value = "";
                if (file) void handleFile(file);
              }}
            />
          </label>
          <button className="btn-ghost text-xs" onClick={downloadMenuTemplate}>Download template (Excel)</button>
        </div>
        <p className="text-xs text-ink-400">
          Existing PLUs are updated; rows without a PLU are matched by item name. New rows are added and
          categories in the file are created automatically. Accepted files: .xlsx, .xls and .csv.
        </p>
        {fileName && <p className="text-xs text-ink-500">Loaded: {fileName} ({preview.length} rows)</p>}
        {result && (
          <div className={`rounded-lg p-3 text-sm ${result.failed === 0 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
            <p className="font-semibold">{result.created} new, {result.updated} updated, {result.failed} failed</p>
            {result.errors.length > 0 && (
              <ul className="mt-1 max-h-32 overflow-y-auto text-xs text-rose-600">
                {result.errors.slice(0, 20).map((error, index) => <li key={index}>• {error}</li>)}
              </ul>
            )}
          </div>
        )}
        {preview.length > 0 && !result && (
          <div className="overflow-x-auto rounded-lg border border-ink-200">
            <table className="w-full text-xs">
              <thead className="bg-ink-50 text-left text-ink-500">
                <tr>{Object.keys(preview[0]).map((header) => <th key={header} className="px-3 py-2 font-medium">{header}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {preview.slice(0, 10).map((row, index) => (
                  <tr key={index}>{Object.values(row).map((value, valueIndex) => <td key={valueIndex} className="px-3 py-2 text-ink-700">{value}</td>)}</tr>
                ))}
              </tbody>
            </table>
            {preview.length > 10 && <p className="px-3 py-2 text-xs text-ink-400">Showing first 10 of {preview.length} rows</p>}
          </div>
        )}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={importing}>Cancel</button>
        <button className="btn-primary" onClick={doImport} disabled={importing || preview.length === 0 || !!result}>
          {importing ? <Spinner size={16} /> : null}Import {preview.length > 0 ? `${preview.length} items` : ""}
        </button>
      </div>
    </Modal>
  );
}

function MenuItemForm({ item, categories, locationId, onClose, onSaved, toasts }: {
  item?: MenuItem; categories: MenuCategory[]; locationId: string | "all";
  onClose: () => void; onSaved: () => void; toasts: Toasts;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [plu, setPlu] = useState(item?.plu ?? "");
  const [price, setPrice] = useState(String(item?.price ?? 0));
  const [costPrice, setCostPrice] = useState(String(item?.cost_price ?? 0));
  const [categoryId, setCategoryId] = useState(item?.category_id ?? "");
  const [vatCat, setVatCat] = useState<VatCategory>(item?.vat_cat ?? "STANDARD_RATED");
  const [imageUrl, setImageUrl] = useState(item?.image_url ?? "");
  const [prepTime, setPrepTime] = useState(String(item?.prep_time_mins ?? 0));
  const [defaultCourse, setDefaultCourse] = useState<OrderCourse>(item?.default_course ?? "none");
  const [allergens, setAllergens] = useState(item?.allergens ?? "");
  const [calories, setCalories] = useState(item?.calories ? String(item.calories) : "");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleImageUpload = async (file: File) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      toasts.error("Connect to the internet to upload images. Everything else saves offline.");
      return;
    }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setUploading(true);
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg";
    // Scoped by store so storage policies can stop one tenant writing over
    // another tenant's images.
    const path = `${storeId}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage.from("product-images").upload(path, file, { cacheControl: "3600", upsert: false });
    setUploading(false);
    if (upErr) { toasts.error(upErr.message); return; }
    const { data: pub } = supabase.storage.from("product-images").getPublicUrl(path);
    setImageUrl(pub.publicUrl);
    toasts.success("Image uploaded");
  };

  const submit = async () => {
    if (!name.trim() || !plu.trim()) { toasts.error("Name and PLU are required"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    const locId = locationId && locationId !== "all" ? locationId : null;
    const payload = {
      name: name.trim(), description: description.trim() || null, plu: plu.trim(),
      price: Number(price) || 0, cost_price: Number(costPrice) || 0, category_id: categoryId || null,
      vat_cat: vatCat, image_url: imageUrl || null, prep_time_mins: Number(prepTime) || 0,
      default_course: defaultCourse, allergens: allergens.trim() || null,
      calories: calories ? Number(calories) : null, is_available: item?.is_available ?? true,
      sort_order: item?.sort_order ?? 0, location_id: item?.location_id ?? locId,
    };
    try {
      await queueMenuItemSave(storeId, { ...payload, id: item?.id ?? newId() });
      toasts.success(item ? "Menu item updated" : "Menu item created");
      onSaved();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not save menu item");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={item ? "Edit menu item" : "New menu item"} size="md">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2 flex items-center gap-4">
          <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-xl border border-ink-200 bg-ink-50">
            {imageUrl ? <img src={imageUrl} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-ink-300"><span className="text-2xl">+</span></div>}
          </div>
          <div className="flex-1">
            <span className="label">Item image</span>
            <input type="file" accept="image/*" className="hidden" id="menu-item-image" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImageUpload(f); }} />
            <div className="flex items-center gap-2">
              <button className="btn-ghost text-xs" onClick={() => document.getElementById("menu-item-image")?.click()} disabled={uploading}>{uploading ? <Spinner size={12} /> : null}Upload</button>
              {imageUrl && <button className="btn-ghost text-xs text-rose-600" onClick={() => setImageUrl("")}>Remove</button>}
            </div>
          </div>
        </div>
        <div className="sm:col-span-2"><span className="label">Name *</span><input className="input" aria-label="Menu item name" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
        <div className="sm:col-span-2"><span className="label">Description</span><textarea className="input min-h-[60px] resize-none" aria-label="Menu item description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Short description for kitchen and display" /></div>
        <div><span className="label">PLU *</span><input className="input" aria-label="Menu item PLU" value={plu} onChange={(e) => setPlu(e.target.value)} placeholder="e.g. M001" /></div>
        <div>
          <span className="label">Category</span>
          <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">No category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div><span className="label">Price incl. VAT (ZMW)</span><input className="input" aria-label="Menu item price" type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div><span className="label">Cost price (ZMW)</span><input className="input" aria-label="Menu item cost price" type="number" step="0.01" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} /></div>
        <div><span className="label">VAT category</span><select className="input" value={vatCat} onChange={(e) => setVatCat(e.target.value as VatCategory)}>{VAT_CATEGORIES.map((v) => <option key={v} value={v}>{vatLabel(v)}</option>)}</select></div>
        <div><span className="label">Default course</span><select className="input" value={defaultCourse} onChange={(e) => setDefaultCourse(e.target.value as OrderCourse)}>{COURSES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
        <div><span className="label">Prep time (minutes)</span><input className="input" type="number" step="1" value={prepTime} onChange={(e) => setPrepTime(e.target.value)} /></div>
        <div><span className="label">Allergens</span><input className="input" value={allergens} onChange={(e) => setAllergens(e.target.value)} placeholder="e.g. nuts, dairy, gluten" /></div>
        <div><span className="label">Calories (kcal)</span><input className="input" type="number" step="1" value={calories} onChange={(e) => setCalories(e.target.value)} /></div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}{item ? "Save changes" : "Create item"}</button>
      </div>
    </Modal>
  );
}

function CategoryForm({ category, locationId, onClose, onSaved, toasts }: {
  category?: MenuCategory; locationId: string | "all";
  onClose: () => void; onSaved: () => void; toasts: Toasts;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [sortOrder, setSortOrder] = useState(String(category?.sort_order ?? 0));
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!name.trim()) { toasts.error("Category name is required"); return; }
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setSaving(true);
    const locId = locationId && locationId !== "all" ? locationId : null;
    const payload = { name: name.trim(), sort_order: Number(sortOrder) || 0, is_active: true, location_id: category?.location_id ?? locId };
    try {
      await queueMenuCategorySave(storeId, { ...payload, id: category?.id ?? newId() });
      toasts.success(category ? "Category updated" : "Category created");
      onSaved();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not save category");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={category ? "Edit category" : "New category"} size="sm">
      <div className="space-y-3">
        <div><span className="label">Name *</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Starters, Mains, Drinks" autoFocus /></div>
        <div><span className="label">Sort order</span><input className="input" type="number" step="1" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} /></div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}{category ? "Save" : "Create"}</button>
      </div>
    </Modal>
  );
}

function DeleteItemConfirm({ item, toasts, onClose, onDeleted }: { item: MenuItem; toasts: Toasts; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setBusy(true);
    try {
      await queueMenuItemDelete(storeId, item.id);
      toasts.success(`"${item.name}" deleted`);
      onDeleted();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not delete item");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Delete menu item" size="sm">
      <p className="text-sm text-ink-700">Delete <span className="font-semibold text-ink-900">{item.name}</span>?</p>
      <p className="mt-1 text-xs text-ink-400">Past orders are not affected.</p>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn-danger" onClick={confirm} disabled={busy}>{busy ? <Spinner size={16} /> : null}Delete</button>
      </div>
    </Modal>
  );
}

function DeleteCategoryConfirm({ category, toasts, onClose, onDeleted }: { category: MenuCategory; toasts: Toasts; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    const storeId = getActiveStoreId();
    if (!storeId) { toasts.error("No active store"); return; }
    setBusy(true);
    try {
      // Items survive: uncategorise them locally and queue the update too.
      const { items } = await readMenu(storeId);
      for (const item of items.filter((i) => i.category_id === category.id)) {
        await queueMenuItemSave(storeId, { id: item.id, category_id: null });
      }
      await queueMenuCategoryDelete(storeId, category.id);
      toasts.success(`Category "${category.name}" deleted`);
      onDeleted();
    } catch (err) {
      toasts.error(err instanceof Error ? err.message : "Could not delete category");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Delete category" size="sm">
      <p className="text-sm text-ink-700">Delete category <span className="font-semibold text-ink-900">{category.name}</span>?</p>
      <p className="mt-1 text-xs text-ink-400">Items in this category will become uncategorized but won't be deleted.</p>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn-danger" onClick={confirm} disabled={busy}>{busy ? <Spinner size={16} /> : null}Delete</button>
      </div>
    </Modal>
  );
}

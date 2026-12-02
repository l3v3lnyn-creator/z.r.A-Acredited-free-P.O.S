import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { VatCategory, ZraProduct } from "../lib/types";
import { formatMoney, vatLabel } from "../lib/money";
import { useProducts } from "../hooks/useProducts";
import { useActiveLocation } from "../hooks/useActiveLocation";
import { useBusinessMode } from "../hooks/useBusinessMode";
import { useDepartments } from "../hooks/useDepartments";
import { Modal } from "../components/Modal";
import { Spinner } from "../components/Spinner";
import { EmptyState } from "../components/EmptyState";
import { ListPageSkeleton } from "../components/Skeleton";
import { registerItem } from "../lib/zra";
import { handleImageError } from "../lib/images";
import {
  downloadXlsx,
  hasSpreadsheetColumn,
  mapSpreadsheetRows,
  normalizeVatCategory,
  parseSpreadsheetInteger,
  parseSpreadsheetNumber,
  readSpreadsheet,
  type SpreadsheetRow,
} from "../lib/spreadsheet";
import type { Toasts } from "../hooks/useToasts";

const VAT_CATEGORIES: VatCategory[] = ["STANDARD_RATED", "ZERO_RATED", "EXEMPT", "NOT_TAXABLE"];

const PRODUCT_SHEET_COLUMNS = [
  "Product Name", "PLU", "Barcode", "Department", "VAT Category", "Price", "Stock",
  "Cost Price", "Reorder Point", "Min Stock", "Max Stock",
];

const PRODUCT_COLUMN_ALIASES: Record<string, string> = {
  name: "name", title: "name", product: "name", product_name: "name", productname: "name",
  item: "name", item_name: "name", itemname: "name", description: "name",
  plu: "plu", code: "plu", sku: "plu", item_code: "plu", itemcode: "plu", plu_code: "plu",
  barcode: "barcode", bar_code: "barcode", gtin: "barcode", ean: "barcode", upc: "barcode",
  department: "department", dept: "department", category: "department", category_name: "department", group: "department",
  vat_cat: "vat_cat", vat_category: "vat_cat", vat: "vat_cat", tax: "vat_cat", tax_category: "vat_cat",
  price: "price", selling_price: "price", selling_incl: "price", selling_price_incl: "price",
  retail_price: "price", unit_price: "price", amount: "price",
  stock: "stock", quantity: "stock", stock_quantity: "stock", qty: "stock", on_hand: "stock",
  onhand: "stock", inventory: "stock",
  cost_price: "cost_price", cost: "cost_price", unit_cost: "cost_price", buying_price: "cost_price",
  reorder_point: "reorder_point", reorder: "reorder_point", reorder_level: "reorder_point", min_reorder: "reorder_point",
  min_stock: "min_stock", minimum_stock: "min_stock",
  max_stock: "max_stock", maximum_stock: "max_stock",
};

export function ProductsView({ toasts }: { toasts: Toasts }) {
  const { locationId } = useActiveLocation();
  const { products, loading, error, reload } = useProducts(locationId);
  const { isRestaurant } = useBusinessMode();
  const itemLabel = isRestaurant ? "menu item" : "product";
  const itemLabelPlural = isRestaurant ? "menu items" : "products";
  const categoryLabel = isRestaurant ? "category" : "department";
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<ZraProduct | null>(null);
  const [creating, setCreating] = useState(false);
  const [registering, setRegistering] = useState<string | null>(null);
  const [bulkRegistering, setBulkRegistering] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState<ZraProduct | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.plu.toLowerCase().includes(q) || (p.bar_code && p.bar_code.toLowerCase().includes(q)));
  }, [products, query]);

  const unregisteredCount = products.filter((p) => !p.zra_registered).length;

  const handleRegister = async (p: ZraProduct) => {
    setRegistering(p.id);
    const result = await registerItem(p.id);
    if (result.ok) toasts.success(`"${p.name}" registered with ZRA`);
    else toasts.error(`Registration failed: ${result.error ?? "unknown"}`);
    setRegistering(null);
    reload();
  };

  const handleBulkRegister = async () => {
    const pending = products.filter((p) => !p.zra_registered);
    if (pending.length === 0) return;
    setBulkRegistering(true);
    let ok = 0;
    for (const p of pending) {
      const result = await registerItem(p.id);
      if (result.ok) ok++;
    }
    setBulkRegistering(false);
    toasts.success(`${ok} of ${pending.length} products registered with ZRA`);
    reload();
  };

  if (loading) return <ListPageSkeleton rows={8} cols={6} />;

  return (
    <div className="flex h-full flex-col">
      <div className="page-toolbar gap-2">
        <div>
          <p className="eyebrow">{isRestaurant ? "Catalogue" : "Inventory"} · Items</p>
          <div className="mt-0.5 flex items-baseline gap-2">
            <h2 className="font-display text-xl font-bold tracking-[-0.03em] text-ink-900">{isRestaurant ? "Menu" : "Products"}</h2>
            <span className="text-[11px] font-medium text-ink-400">{products.length}</span>
          </div>
        </div>
        <div className="ml-auto flex flex-1 flex-wrap items-center gap-2 sm:flex-none">
          <input className="input sm:w-52" placeholder={`Search ${itemLabelPlural}…`} value={query} onChange={(e) => setQuery(e.target.value)} />
          {unregisteredCount > 0 && (
            <button className="btn-ghost whitespace-nowrap text-xs" onClick={handleBulkRegister} disabled={bulkRegistering}>
              {bulkRegistering ? <Spinner size={14} /> : null}Register all ({unregisteredCount})
            </button>
          )}
          <button className="btn-ghost whitespace-nowrap text-xs" onClick={downloadSampleTemplate} title="Download an Excel import template">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M8 13h2v4H8z" /><path d="M12 11h2v6h-2z" /><path d="M16 15h2v2h-2z" /></svg>
            Template
          </button>
          <button className="btn-outline whitespace-nowrap text-xs" onClick={() => exportProducts(filtered)} disabled={filtered.length === 0} title="Export current products to Excel">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M7 10l5 5 5-5" /><path d="M12 15V3" /></svg>
            Export Excel
          </button>
          <button className="btn-outline whitespace-nowrap text-xs" onClick={() => setImporting(true)} title="Import products from Excel or CSV">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="M17 8l-5-5-5 5" /><path d="M12 3v12" /></svg>
            Import
          </button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setCreating(true)}>+ New</button>
        </div>
      </div>
      {error ? (
        <EmptyState title="Could not load products" description={error} action={<button className="btn-primary" onClick={reload}>Retry</button>} />
      ) : filtered.length === 0 ? (
        <EmptyState title={`No ${itemLabelPlural} yet`} description={`Create your first ${itemLabel} to start selling.`} action={<button className="btn-primary" onClick={() => setCreating(true)}>+ New {itemLabel}</button>} />
      ) : (
        <div className="flex-1 overflow-y-auto">
          <table className="hidden w-full text-sm md:table">
            <thead className="sticky top-0 z-10 bg-[#f8f6f1]/95 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500 backdrop-blur-sm">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2 font-medium">Name</th><th className="px-4 py-2 font-medium">PLU</th>
                <th className="px-4 py-2 font-medium">Barcode</th><th className="px-4 py-2 font-medium">{isRestaurant ? "Category" : "Dept"}</th>
                <th className="px-4 py-2 font-medium">VAT</th><th className="px-4 py-2 text-right font-medium">Price</th>
                <th className="px-4 py-2 text-right font-medium">Stock</th><th className="px-4 py-2 font-medium">ZRA</th><th className="px-4 py-2"></th><th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-ink-50">
                  <td className="px-4 py-2.5 font-medium text-ink-900">
                  <div className="flex items-center gap-2.5">
                    {p.image_url ? <img src={p.image_url} alt="" onError={handleImageError} className="h-8 w-8 flex-shrink-0 rounded object-cover" /> : <div className="h-8 w-8 flex-shrink-0 rounded bg-ink-100" />}
                    {p.name}
                  </div>
                </td>
                  <td className="px-4 py-2.5 text-ink-600">{p.plu}</td>
                  <td className="px-4 py-2.5 text-ink-600">{p.bar_code ?? "—"}</td>
                  <td className="px-4 py-2.5 text-ink-600">{p.department ?? "—"}</td>
                  <td className="px-4 py-2.5"><span className="chip whitespace-nowrap bg-ink-100 text-[10px] text-ink-600">{vatLabel(p.vat_cat)}</span></td>
                  <td className="px-4 py-2.5 text-right font-semibold text-ink-900">{formatMoney(p.selling_incl)}</td>
                  <td className="px-4 py-2.5 text-right text-ink-700">{p.stock_quantity.toFixed(0)}</td>
                  <td className="px-4 py-2.5">{p.zra_registered ? <span className="chip bg-brand-100 text-brand-700">Registered</span> : <span className="chip bg-amber-100 text-amber-700">Pending</span>}</td>
                  <td className="px-4 py-2.5 text-right">
                    {!p.zra_registered && (
                      <button className="btn-primary text-xs" onClick={() => handleRegister(p)} disabled={registering === p.id}>
                        {registering === p.id ? <Spinner size={12} /> : "Register"}
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap"><button className="btn-ghost text-xs" onClick={() => setEditing(p)}>Edit</button><button className="btn-ghost text-xs text-rose-600 ml-1" onClick={() => setDeleting(p)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="divide-y divide-ink-100 md:hidden">
            {filtered.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                {p.image_url ? <img src={p.image_url} alt="" onError={handleImageError} className="h-10 w-10 flex-shrink-0 rounded object-cover" /> : <div className="h-10 w-10 flex-shrink-0 rounded bg-ink-100" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">{p.name}</p>
                  <p className="text-xs text-ink-400">PLU {p.plu} · {p.department ?? "—"} · {p.stock_quantity.toFixed(0)} in stock</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-bold text-brand-700">{formatMoney(p.selling_incl)}</p>
                  <div className="flex items-center justify-end gap-1.5">
                    {!p.zra_registered && (
                      <button className="btn-primary text-xs" onClick={() => handleRegister(p)} disabled={registering === p.id}>
                        {registering === p.id ? <Spinner size={12} /> : "Register"}
                      </button>
                    )}
                    <button className="btn-ghost text-xs" onClick={() => setEditing(p)}>Edit</button>
                    <button className="btn-ghost text-xs text-rose-600" onClick={() => setDeleting(p)}>Delete</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {creating && <ProductForm toasts={toasts} locationId={locationId} isRestaurant={isRestaurant} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
      {editing && <ProductForm toasts={toasts} locationId={locationId} isRestaurant={isRestaurant} product={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {importing && <ImportProductsModal toasts={toasts} onClose={() => setImporting(false)} onImported={reload} onSaved={() => { setImporting(false); reload(); }} />}
      {deleting && <DeleteConfirm product={deleting} toasts={toasts} isRestaurant={isRestaurant} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); reload(); }} />}
    </div>
  );
}

function ProductForm({ product, onClose, onSaved, toasts, locationId, isRestaurant }: { product?: ZraProduct; onClose: () => void; onSaved: () => void; toasts: Toasts; locationId: string | "all"; isRestaurant: boolean }) {
  const { departments, reload: reloadDepts, addDepartment, updateDepartment, deleteDepartment } = useDepartments();
  const [name, setName] = useState(product?.name ?? "");
  const [plu, setPlu] = useState(product?.plu ?? "");
  const [barcode, setBarcode] = useState(product?.bar_code ?? "");
  const [department, setDepartment] = useState(product?.department ?? "");
  const [price, setPrice] = useState(String(product?.selling_incl ?? 0));
  const [stock, setStock] = useState(String(product?.stock_quantity ?? 0));
  const [vatCat, setVatCat] = useState<VatCategory>(product?.vat_cat ?? "STANDARD_RATED");
  const [reorderPoint, setReorderPoint] = useState(String(product?.reorder_point ?? 10));
  const [minStock, setMinStock] = useState(String(product?.min_stock ?? 0));
  const [maxStock, setMaxStock] = useState(String(product?.max_stock ?? 0));
  const [costPrice, setCostPrice] = useState(String(product?.cost_price ?? 0));
  const [imageUrl, setImageUrl] = useState(product?.image_url ?? "");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newDeptName, setNewDeptName] = useState("");
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [editingDeptName, setEditingDeptName] = useState("");
  const [showDeptManager, setShowDeptManager] = useState(false);

  const handleImageUpload = async (file: File) => {
    setUploading(true);
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg";
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage.from("product-images").upload(path, file, { cacheControl: "3600", upsert: false });
    setUploading(false);
    if (upErr) { toasts.error(upErr.message); return; }
    const { data: pub } = supabase.storage.from("product-images").getPublicUrl(path);
    setImageUrl(pub.publicUrl);
    toasts.success("Image uploaded");
  };

  const submit = async () => {
    if (!name.trim() || !plu.trim()) { toasts.error("Name and PLU are required"); return; }
    setSaving(true);
    const payload = {
      name: name.trim(), plu: plu.trim(), bar_code: barcode.trim() || null,
      department: department.trim() || null, selling_incl: Number(price) || 0,
      stock_quantity: Number(stock) || 0, vat_cat: vatCat, reorder_point: Number(reorderPoint) || 0, min_stock: Number(minStock) || 0, max_stock: Number(maxStock) || 0, cost_price: Number(costPrice) || 0, type: "singleItem",
      country_of_origin: product?.country_of_origin ?? "ZM", item_ty_cd: "2",
      pkg_unit_cd: "NT", qty_unit_cd: "UOS",
      tax_ty_cd: vatCat === "STANDARD_RATED" ? "A" : "D", use_yn: "Y",
      archive: false, zra_registered: product?.zra_registered ?? false,
      image_url: imageUrl || null,
      item_status: product?.item_status ?? "PENDING", updated_at: new Date().toISOString(),
    };
    let productId: string | undefined = product?.id;
    let err;
    if (product) ({ error: err } = await supabase.from("zra_products").update(payload).eq("id", product.id));
    else {
      const { data: inserted, error: insErr } = await supabase.from("zra_products").insert({ ...payload, localid: crypto.randomUUID() }).select("id").maybeSingle();
      err = insErr;
      productId = (inserted as { id: string } | null)?.id;
    }
    if (err) { setSaving(false); toasts.error(err.message); return; }

    if (productId) {
      const targetLocId = locationId && locationId !== "all" ? locationId : await firstActiveLocationId();
      if (targetLocId) {
        const qty = Number(stock) || 0;
        const { data: existing } = await supabase.from("stock_levels").select("id").eq("product_id", productId).eq("location_id", targetLocId).maybeSingle();
        if (existing) {
          await supabase.from("stock_levels").update({ quantity: qty, updated_at: new Date().toISOString() }).eq("id", (existing as { id: string }).id);
        } else {
          await supabase.from("stock_levels").insert({ product_id: productId, location_id: targetLocId, quantity: qty });
        }
      }
    }

    setSaving(false);
    toasts.success(product ? `${isRestaurant ? "Menu item" : "Product"} updated` : `${isRestaurant ? "Menu item" : "Product"} created`);
    onSaved();
  };

  const handleAddDept = async () => {
    const r = await addDepartment(newDeptName);
    if (r.ok) { setNewDeptName(""); reloadDepts(); }
    else { toasts.error(r.error!); }
  };

  return (
    <Modal open onClose={onClose} title={product ? `Edit ${isRestaurant ? "menu item" : "product"}` : `New ${isRestaurant ? "menu item" : "product"}`} size="md">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2 flex items-center gap-4">
          <div className="h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg border border-ink-200 bg-ink-50">
            {imageUrl ? <img src={imageUrl} alt="Product" onError={handleImageError} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-ink-300"><span className="text-2xl">+</span></div>}
          </div>
          <div className="flex-1">
            <span className="label">{isRestaurant ? "Item image" : "Product image"}</span>
            <input type="file" accept="image/*" className="hidden" id="product-image-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImageUpload(f); }} />
            <div className="flex items-center gap-2">
              <button className="btn-ghost text-xs" onClick={() => document.getElementById("product-image-input")?.click()} disabled={uploading}>{uploading ? <Spinner size={12} /> : null}Upload</button>
              {imageUrl && <button className="btn-ghost text-xs text-error-600" onClick={() => setImageUrl("")}>Remove</button>}
            </div>
          </div>
        </div>
        <div className="sm:col-span-2"><span className="label">Name *</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><span className="label">PLU *</span><input className="input" value={plu} onChange={(e) => setPlu(e.target.value)} /></div>
        <div><span className="label">Barcode</span><input className="input" value={barcode} onChange={(e) => setBarcode(e.target.value)} /></div>
        <div>
  <div className="flex items-center justify-between">
    <span className="label">{isRestaurant ? "Category" : "Department"}</span>
    <button type="button" className="text-[11px] font-medium text-brand-700 hover:text-brand-800" onClick={() => { setShowDeptManager((v) => !v); setNewDeptName(""); setEditingDeptId(null); setEditingDeptName(""); }}>
      {showDeptManager ? "Close" : "Manage"}
    </button>
  </div>
  <select className="input" value={department} onChange={(e) => setDepartment(e.target.value)}>
    <option value="">— None —</option>
    {departments.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
  </select>
  {showDeptManager && (
    <div className="mt-2 space-y-2 rounded-lg border border-ink-200 bg-ink-50 p-3">
      <p className="text-xs font-medium text-ink-700">Departments</p>
      {departments.length === 0 ? <p className="text-xs text-ink-400">No departments yet. Add one below.</p> : null}
      {departments.map((d) => (
        <div key={d.id} className="flex items-center gap-2">
          {editingDeptId === d.id ? (
            <>
              <input className="input flex-1" value={editingDeptName} onChange={(e) => setEditingDeptName(e.target.value)} autoFocus />
              <button className="btn-primary text-xs px-2 py-1" onClick={async () => { const r = await updateDepartment(d.id, editingDeptName); if (r.ok) { setEditingDeptId(null); setEditingDeptName(""); reloadDepts(); } else { toasts.error(r.error!); } }}>Save</button>
              <button className="btn-ghost text-xs px-2 py-1" onClick={() => { setEditingDeptId(null); setEditingDeptName(""); }}>Cancel</button>
            </>
          ) : (
            <>
              <span className="flex-1 text-sm text-ink-800">{d.name}</span>
              <button className="btn-ghost text-xs" onClick={() => { setEditingDeptId(d.id); setEditingDeptName(d.name); }}>Rename</button>
              <button className="btn-ghost text-xs text-rose-600" onClick={async () => { if (confirm(`Delete "${d.name}"? Products using it will keep the name.`)) { const r = await deleteDepartment(d.id); if (r.ok) reloadDepts(); else toasts.error(r.error!); } }}>Delete</button>
            </>
          )}
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <input className="input flex-1" placeholder="New department…" value={newDeptName} onChange={(e) => setNewDeptName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAddDept(); } }} />
        <button className="btn-primary text-xs px-3 py-1.5" onClick={handleAddDept}>Add</button>
      </div>
    </div>
  )}
</div>
        <div><span className="label">VAT category</span><select className="input" value={vatCat} onChange={(e) => setVatCat(e.target.value as VatCategory)}>{VAT_CATEGORIES.map((v) => <option key={v} value={v}>{vatLabel(v)}</option>)}</select></div>
        <div><span className="label">Price incl. VAT (ZMW)</span><input className="input" type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div><span className="label">Stock quantity</span><input className="input" type="number" step="1" value={stock} onChange={(e) => setStock(e.target.value)} /></div>
        <div><span className="label">Cost price (ZMW)</span><input className="input" type="number" step="0.01" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} /></div>
        <div><span className="label">Reorder point</span><input className="input" type="number" step="1" value={reorderPoint} onChange={(e) => setReorderPoint(e.target.value)} /></div>
        <div><span className="label">Min stock</span><input className="input" type="number" step="1" value={minStock} onChange={(e) => setMinStock(e.target.value)} /></div>
        <div><span className="label">Max stock</span><input className="input" type="number" step="1" value={maxStock} onChange={(e) => setMaxStock(e.target.value)} /></div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? <Spinner size={16} /> : null}{product ? "Save changes" : "Create product"}</button>
      </div>
    </Modal>
  );
}

function DeleteConfirm({ product, toasts, onClose, onDeleted, isRestaurant }: { product: ZraProduct; toasts: Toasts; onClose: () => void; onDeleted: () => void; isRestaurant: boolean }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    const { error } = await supabase.from("zra_products").delete().eq("id", product.id);
    setBusy(false);
    if (error) { toasts.error(error.message); return; }
    toasts.success(`"${product.name}" deleted`);
    onDeleted();
  };
  return (
    <Modal open onClose={onClose} title={`Delete ${isRestaurant ? "menu item" : "product"}`} size="sm">
      <div className="space-y-3">
        <p className="text-sm text-ink-700">Are you sure you want to delete <span className="font-semibold text-ink-900">{product.name}</span> (PLU {product.plu})?</p>
        <p className="text-xs text-ink-400">This will remove the {isRestaurant ? "item" : "product"} from your catalog. Past sales records are not affected.</p>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn bg-rose-600 text-white hover:bg-rose-700" onClick={confirm} disabled={busy}>{busy ? <Spinner size={16} /> : null}Delete</button>
      </div>
    </Modal>
  );
}

async function firstActiveLocationId(): Promise<string | null> {
  const { data } = await supabase.from("inventory_locations").select("id").eq("is_active", true).order("name", { ascending: true }).limit(1);
  return (data as { id: string }[])?.[0]?.id ?? null;
}

async function exportProducts(products: ZraProduct[]) {
  if (products.length === 0) return;
  const rows = products.map((product) => ({
    "Product Name": product.name,
    "PLU": product.plu,
    "Barcode": product.bar_code ?? "",
    "Department": product.department ?? "",
    "VAT Category": product.vat_cat,
    "Price": product.selling_incl,
    "Stock": product.stock_quantity,
    "Cost Price": product.cost_price ?? 0,
    "Reorder Point": product.reorder_point ?? 0,
    "Min Stock": product.min_stock ?? 0,
    "Max Stock": product.max_stock ?? 0,
    "ZRA Registered": product.zra_registered ? "Yes" : "No",
    "ZRA Status": product.item_status,
  }));

  await downloadXlsx(
    `products-export-${new Date().toISOString().slice(0, 10)}.xlsx`,
    "Products",
    rows,
    [...PRODUCT_SHEET_COLUMNS, "ZRA Registered", "ZRA Status"],
  );
}

async function downloadSampleTemplate() {
  const samples = [
    { "Product Name": "Coca Cola 500ml", "PLU": "BEV001", "Barcode": "6001234500011", "Department": "Beverages", "VAT Category": "STANDARD_RATED", "Price": 8.0, "Stock": 120, "Cost Price": 5.5, "Reorder Point": 24, "Min Stock": 10, "Max Stock": 300 },
    { "Product Name": "Sunlight Soap 200g", "PLU": "HSH002", "Barcode": "6001234500028", "Department": "Household", "VAT Category": "STANDARD_RATED", "Price": 4.5, "Stock": 80, "Cost Price": 3.0, "Reorder Point": 20, "Min Stock": 10, "Max Stock": 200 },
    { "Product Name": "Rice 2kg Bag", "PLU": "GRC003", "Barcode": "6001234500035", "Department": "Groceries", "VAT Category": "STANDARD_RATED", "Price": 45.0, "Stock": 50, "Cost Price": 38.0, "Reorder Point": 10, "Min Stock": 5, "Max Stock": 100 },
    { "Product Name": "Exercise Book A4", "PLU": "STN004", "Barcode": "6001234500042", "Department": "Stationery", "VAT Category": "STANDARD_RATED", "Price": 12.0, "Stock": 200, "Cost Price": 7.5, "Reorder Point": 40, "Min Stock": 20, "Max Stock": 500 },
    { "Product Name": "Bread Loaf White", "PLU": "BKR005", "Barcode": "6001234500059", "Department": "Bakery", "VAT Category": "EXEMPT", "Price": 10.0, "Stock": 60, "Cost Price": 6.0, "Reorder Point": 15, "Min Stock": 5, "Max Stock": 120 },
  ];
  await downloadXlsx("product-import-template.xlsx", "Products", samples, PRODUCT_SHEET_COLUMNS);
}

function ImportProductsModal({ toasts, onClose, onSaved, onImported }: {
  toasts: Toasts; onClose: () => void; onSaved: () => void; onImported: () => void;
}) {
  const [preview, setPreview] = useState<SpreadsheetRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{ created: number; updated: number; failed: number; errors: string[] } | null>(null);
  const [locations, setLocations] = useState<{ id: string; name: string }[]>([]);
  const [locationId, setLocationId] = useState("");

  useEffect(() => {
    supabase.from("inventory_locations").select("id, name").eq("is_active", true).order("name", { ascending: true }).then(({ data }) => {
      const locs = (data as { id: string; name: string }[]) ?? [];
      setLocations(locs);
      if (locs.length > 0) setLocationId(locs[0].id);
    });
  }, []);

  const handleFile = async (file: File) => {
    setFileName(file.name);
    setResult(null);
    try {
      const rows = mapSpreadsheetRows(await readSpreadsheet(file), PRODUCT_COLUMN_ALIASES);
      setPreview(rows);
      if (rows.length === 0) toasts.error("No data rows found in the file");
    } catch {
      setPreview([]);
      toasts.error("Could not read the file. Please use an Excel or CSV template.");
    }
  };

  const doImport = async () => {
    if (preview.length === 0) { toasts.error("No data to import"); return; }
    if (!locationId) { toasts.error("Please select a location"); return; }

    setImporting(true);
    setResult(null);
    let created = 0;
    let updated = 0;
    let failed = 0;
    const errors: string[] = [];

    const plus = [...new Set(preview.map((row) => row.plu?.trim()).filter((plu): plu is string => Boolean(plu)))];
    const existingResult = plus.length > 0
      ? await supabase.from("zra_products").select("*").in("plu", plus)
      : { data: [] as ZraProduct[], error: null };

    if (existingResult.error) {
      setImporting(false);
      setResult({ created: 0, updated: 0, failed: preview.length, errors: [existingResult.error.message] });
      toasts.error(existingResult.error.message);
      return;
    }

    const existingByPlu = new Map<string, ZraProduct>();
    for (const product of (existingResult.data as ZraProduct[]) ?? []) existingByPlu.set(product.plu, product);

    for (let index = 0; index < preview.length; index++) {
      const row = preview[index];
      const rowNumber = index + 2;
      const plu = row.plu?.trim();
      const existing = plu ? existingByPlu.get(plu) : undefined;
      const name = row.name?.trim() || existing?.name?.trim();

      if (!name || !plu) {
        failed++;
        errors.push(`Row ${rowNumber}: item name and PLU are required`);
        continue;
      }

      const stockProvided = hasSpreadsheetColumn(row, "stock");
      const vatCat = normalizeVatCategory(row.vat_cat, existing?.vat_cat ?? "STANDARD_RATED");
      const stock = stockProvided
        ? parseSpreadsheetNumber(row.stock, Number(existing?.stock_quantity ?? 0))
        : Number(existing?.stock_quantity ?? 0);

      const payload = {
        name,
        plu,
        bar_code: hasSpreadsheetColumn(row, "barcode") ? row.barcode?.trim() || null : existing?.bar_code ?? null,
        department: hasSpreadsheetColumn(row, "department") ? row.department?.trim() || null : existing?.department ?? null,
        selling_incl: parseSpreadsheetNumber(row.price, Number(existing?.selling_incl ?? 0)),
        stock_quantity: stock,
        cost_price: parseSpreadsheetNumber(row.cost_price, Number(existing?.cost_price ?? 0)),
        reorder_point: parseSpreadsheetInteger(row.reorder_point, Number(existing?.reorder_point ?? 0)),
        min_stock: parseSpreadsheetInteger(row.min_stock, Number(existing?.min_stock ?? 0)),
        max_stock: parseSpreadsheetInteger(row.max_stock, Number(existing?.max_stock ?? 0)),
        vat_cat: vatCat,
        type: "singleItem",
        country_of_origin: existing?.country_of_origin ?? "ZM",
        item_ty_cd: existing?.item_ty_cd ?? "2",
        pkg_unit_cd: existing?.pkg_unit_cd ?? "NT",
        qty_unit_cd: existing?.qty_unit_cd ?? "UOS",
        tax_ty_cd: vatCat === "STANDARD_RATED" ? "A" : "D",
        use_yn: existing?.use_yn ?? "Y",
        archive: false,
        updated_at: new Date().toISOString(),
      };

      let error;
      let productId: string | undefined = existing?.id;

      if (existing) {
        ({ error } = await supabase.from("zra_products").update(payload).eq("id", existing.id));
        if (error) {
          failed++;
          errors.push(`${name}: ${error.message}`);
        } else {
          updated++;
          existingByPlu.set(plu, { ...existing, ...payload });
        }
      } else {
        const { data: inserted, error: insertError } = await supabase
          .from("zra_products")
          .insert({ ...payload, zra_registered: false, item_status: "PENDING", localid: crypto.randomUUID() })
          .select("*")
          .maybeSingle();
        error = insertError;
        if (error) {
          failed++;
          errors.push(`${name}: ${error.message}`);
        } else {
          created++;
          const insertedProduct = inserted as ZraProduct | null;
          productId = insertedProduct?.id;
          if (insertedProduct) existingByPlu.set(plu, insertedProduct);
        }
      }

      if (!error && productId && (stockProvided || !existing)) {
        const quantity = stockProvided ? stock : 0;
        const { data: stockLevel } = await supabase
          .from("stock_levels")
          .select("id")
          .eq("product_id", productId)
          .eq("location_id", locationId)
          .maybeSingle();

        if (stockLevel) {
          await supabase.from("stock_levels").update({ quantity, updated_at: new Date().toISOString() }).eq("id", (stockLevel as { id: string }).id);
        } else {
          await supabase.from("stock_levels").insert({ product_id: productId, location_id: locationId, quantity });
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
    <Modal open onClose={onClose} title="Import products" size="lg">
      <div className="space-y-4">
        <div>
          <span className="label">Stock location *</span>
          <select className="input" value={locationId} onChange={(e) => setLocationId(e.target.value)} disabled={locations.length === 0}>
            {locations.length === 0 ? <option value="">No active locations</option> : locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <p className="mt-1 text-xs text-ink-400">Stock quantities from the file will be applied to this location.</p>
        </div>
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
          <button className="btn-ghost text-xs" onClick={downloadSampleTemplate}>Download template (Excel)</button>
        </div>
        <p className="text-xs text-ink-400">Existing PLUs are updated; new rows are added. Accepted files: .xlsx, .xls and .csv.</p>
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
        <button className="btn-primary" onClick={doImport} disabled={importing || preview.length === 0 || !!result || !locationId}>
          {importing ? <Spinner size={16} /> : null}Import {preview.length > 0 ? `${preview.length} products` : ""}
        </button>
      </div>
    </Modal>
  );
}

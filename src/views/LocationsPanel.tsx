import { useCallback, useEffect, useState } from "react";
import { getActiveStoreId } from "../lib/activeStore";
import { Modal } from "../components/Modal";
import { EmptyState } from "../components/EmptyState";
import { Spinner } from "../components/Spinner";
import type { Toasts } from "../hooks/useToasts";
import { listAccounts, saveAccount, deleteAccount } from "../lib/accounting";

// ── Warehouse / Location model ──────────────────────────────────────────────

interface LocalWarehouse {
  id: string;
  store_id: string;
  name: string;
  code: string;
  address: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface WarehouseInput {
  id?: string;
  name: string;
  code: string;
  address?: string | null;
  is_active?: boolean;
}

export function LocationsPanel({ toasts }: { toasts: Toasts }) {
  const storeId = getActiveStoreId();
  const [locations, setLocations] = useState<LocalWarehouse[]>([]);
  const [loading, setLoading] = useState(true);
  const [warehouseModal, setWarehouseModal] = useState<LocalWarehouse | "new" | null>(null);

  const load = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    try {
      // Use existing accounts table to store warehouse data for now,
      // since we're integrating incrementally. Code uses WAREHOUSE_ prefix.
      const rows = await listAccounts(storeId);
      const whRows = rows.filter((a) => a.code.startsWith("WH"));
      setLocations(
        whRows.map((a) => ({
          id: a.id,
          store_id: a.store_id,
          name: a.name,
          code: a.code,
          address: a.description ?? null,
          is_active: a.is_active,
          created_at: a.created_at,
          updated_at: a.updated_at,
        })),
      );
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!storeId) {
    return <EmptyState title="No active store" description="Sign in and select a store." />;
  }
  if (loading) return <div className="flex h-full items-center justify-center text-ink-400"><Spinner size={26} /></div>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink-900">Warehouses</p>
          <p className="text-xs text-ink-500">Manage storage locations for inventory.</p>
        </div>
        <button className="btn-primary" onClick={() => setWarehouseModal("new")}>New warehouse</button>
      </div>

      {locations.length === 0 ? (
        <EmptyState title="No warehouses yet" description="Add your first warehouse to track inventory by location." action={<button className="btn-primary" onClick={() => setWarehouseModal("new")}>Add warehouse</button>} />
      ) : (
        <div className="card overflow-hidden">
          <div className="divide-y divide-ink-100">
            {locations.map((w) => (
              <div key={w.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-900">{w.name}</p>
                  <p className="text-[11px] text-ink-500 code-style">{w.code}</p>
                </div>
                <div className="text-right">
                  {!w.is_active && (
                    <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[10px] font-semibold text-ink-500">Inactive</span>
                  )}
                  <button className="text-[11px] font-semibold text-brand-700 hover:underline" onClick={() => setWarehouseModal(w)}>Edit</button>
                  <button
                    className="text-[11px] font-semibold text-error-600 hover:underline"
                    onClick={async () => {
                      if (!window.confirm(`Remove warehouse ${w.name}?`)) return;
                      await deleteAccount(storeId, w.id);
                      toasts.success("Warehouse removed");
                      await load();
                    }}
                  >Remove</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <Modal open={warehouseModal !== null} onClose={() => setWarehouseModal(null)} title={warehouseModal === "new" ? "New warehouse" : "Edit warehouse"} size="lg">
        {warehouseModal !== null && (
          <WarehouseForm
            warehouse={warehouseModal === "new" ? null : warehouseModal}
            onCancel={() => setWarehouseModal(null)}
            onSubmit={async (input: WarehouseInput) => {
              try {
                await saveAccount(storeId, {
                  id: warehouseModal === "new" ? undefined : warehouseModal.id,
                  code: input.code,
                  name: input.name,
                  type: "asset",
                  class: "current_asset",
                  description: input.address || null,
                  is_active: input.is_active ?? true,
                });
                toasts.success(warehouseModal === "new" ? "Warehouse added" : "Warehouse updated");
                setWarehouseModal(null);
                await load();
              } catch (err) {
                toasts.error(err instanceof Error ? err.message : "Could not save warehouse");
              }
            }}
          />
        )}
      </Modal>
    </div>
  );
}

interface FieldProps { label: string; children: React.ReactNode }
function Field({ label, children }: FieldProps) {
  return <label className="text-xs font-medium text-ink-500">{label}{children}</label>;
}

interface WarehouseFormProps {
  warehouse: LocalWarehouse | null;
  onCancel: () => void;
  onSubmit: (input: WarehouseInput) => void;
}
function WarehouseForm({ warehouse, onCancel, onSubmit }: WarehouseFormProps) {
  const [name, setName] = useState(warehouse?.name ?? "");
  const [code, setCode] = useState(warehouse?.code ?? "WH001");
  const [address, setAddress] = useState(warehouse?.address ?? "");
  const [active, setActive] = useState(warehouse?.is_active ?? true);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ name, code, address: address || null, is_active: active });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        <Field label="Code"><input className="input mt-1" value={code} onChange={(e) => setCode(e.target.value)} required placeholder="WH001" /></Field>
        <Field label="Address"><input className="input mt-1" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" /></Field>
        <Field label="Active"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /></Field>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary">{warehouse ? "Save changes" : "Create warehouse"}</button>
      </div>
    </form>
  );
}
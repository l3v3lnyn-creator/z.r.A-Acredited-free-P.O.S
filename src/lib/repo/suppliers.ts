import { db, newId, type LocalSupplier } from "../db";
import { logAudit } from "../audit";

/**
 * Supplier directory, stored on the till so purchase orders can name a supplier
 * with no network. It is deliberately local: the server schema has no supplier
 * table, so syncing a local id in a PO would fail a foreign key. The PO itself
 * still syncs, with `supplier_id` cleared in the queued payload.
 */

export interface SupplierInput {
  id?: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  isActive?: boolean;
}

export async function listSuppliers(storeId: string, includeInactive = false): Promise<LocalSupplier[]> {
  const rows = await db.suppliers.where({ store_id: storeId }).toArray();
  return rows
    .filter((s) => includeInactive || s.is_active)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getSupplier(storeId: string, id: string | null | undefined): Promise<LocalSupplier | null> {
  if (!id) return null;
  const row = await db.suppliers.get(id);
  return row && row.store_id === storeId ? row : null;
}

export async function saveSupplier(storeId: string, input: SupplierInput): Promise<LocalSupplier> {
  const name = input.name.trim();
  if (!name) throw new Error("Supplier name is required");

  const existingRows = await db.suppliers.where({ store_id: storeId }).toArray();
  const duplicate = existingRows.find(
    (s) => s.id !== input.id && s.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) throw new Error(`A supplier named "${name}" already exists`);

  const now = new Date().toISOString();
  const current = input.id ? await db.suppliers.get(input.id) : undefined;
  if (current && current.store_id !== storeId) throw new Error("Supplier not found");

  const row: LocalSupplier = {
    id: current?.id ?? newId(),
    store_id: storeId,
    name,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    notes: input.notes?.trim() || null,
    is_active: input.isActive ?? current?.is_active ?? true,
    created_at: current?.created_at ?? now,
    updated_at: now,
  };

  await db.suppliers.put(row);

  await logAudit({
    storeId,
    action: current ? "supplier.update" : "supplier.create",
    entity: "supplier",
    entityId: row.id,
    summary: `${current ? "Updated" : "Added"} supplier ${row.name}`,
    details: { phone: row.phone, email: row.email, active: row.is_active },
  });

  return row;
}

/** Suppliers are retired, never deleted, so old purchase orders keep a name. */
export async function archiveSupplier(storeId: string, id: string): Promise<void> {
  const current = await db.suppliers.get(id);
  if (!current || current.store_id !== storeId) return;
  await db.suppliers.update(id, { is_active: false, updated_at: new Date().toISOString() });
  await logAudit({
    storeId,
    action: "supplier.delete",
    entity: "supplier",
    entityId: id,
    summary: `Archived supplier ${current.name}`,
  });
}

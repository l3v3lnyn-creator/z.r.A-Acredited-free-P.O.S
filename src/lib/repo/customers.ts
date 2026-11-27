import { db, newId, type LocalCustomer } from "../db";
import { getDeviceId } from "../device";
import { noteLocalWrite } from "../sync/engine";
import { enqueueOp, makeOp } from "../sync/queue";

export interface CustomerInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}

export async function listCustomers(storeId: string): Promise<LocalCustomer[]> {
  const rows = await db.customers.where({ store_id: storeId }).toArray();
  return rows
    .filter((c) => !c.deleted_at)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getCustomer(storeId: string, id: string): Promise<LocalCustomer | undefined> {
  const customer = await db.customers.get(id);
  return customer && customer.store_id === storeId ? customer : undefined;
}

export async function createCustomer(storeId: string, input: CustomerInput): Promise<LocalCustomer> {
  const now = new Date().toISOString();
  const customer: LocalCustomer = {
    id: newId(),
    store_id: storeId,
    name: input.name.trim() || "Customer",
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    notes: input.notes?.trim() || null,
    balance: 0,
    created_at: now,
    updated_at: now,
  };

  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "customer",
    entityId: customer.id,
    op: "insert",
    payload: { ...customer },
  });

  await db.transaction("rw", db.customers, db.outbox, async () => {
    await db.customers.put(customer);
    await enqueueOp(op);
  });

  void noteLocalWrite(storeId);
  return customer;
}

export async function updateCustomer(
  storeId: string,
  id: string,
  patch: Partial<CustomerInput>,
): Promise<void> {
  const existing = await db.customers.get(id);
  if (!existing) return;

  const now = new Date().toISOString();
  const next: LocalCustomer = {
    ...existing,
    ...(patch.name !== undefined ? { name: patch.name.trim() || existing.name } : {}),
    ...(patch.phone !== undefined ? { phone: patch.phone?.trim() || null } : {}),
    ...(patch.email !== undefined ? { email: patch.email?.trim() || null } : {}),
    ...(patch.address !== undefined ? { address: patch.address?.trim() || null } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes?.trim() || null } : {}),
    updated_at: now,
  };

  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "customer",
    entityId: id,
    op: "update",
    payload: { ...next },
    baseUpdatedAt: existing.updated_at,
  });

  await db.transaction("rw", db.customers, db.outbox, async () => {
    await db.customers.put(next);
    await enqueueOp(op);
  });

  void noteLocalWrite(storeId);
}

export async function deleteCustomer(storeId: string, id: string): Promise<void> {
  const existing = await db.customers.get(id);
  if (!existing) return;

  const now = new Date().toISOString();
  const op = makeOp({
    storeId,
    deviceId: getDeviceId(),
    entity: "customer",
    entityId: id,
    op: "delete",
    payload: { id, localid: existing.id },
  });

  await db.transaction("rw", db.customers, db.outbox, async () => {
    await db.customers.update(id, { deleted_at: now, updated_at: now });
    await enqueueOp(op);
  });

  void noteLocalWrite(storeId);
}

/** Outstanding balance derived from the sales themselves (never stale). */
export async function customerBalance(storeId: string, customerId: string): Promise<number> {
  const rows = await db.invoices.where({ store_id: storeId }).toArray();
  return rows
    .filter((r) => r.pos_customer_id === customerId && !r.deleted_at)
    .reduce((sum, r) => sum + Number(r.balance_due ?? 0), 0);
}

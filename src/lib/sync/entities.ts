/**
 * The entities the sync engine can queue. Kept in its own module so both the
 * database schema and the validators can use it without importing Dexie.
 */
export const OUTBOX_ENTITIES = [
  "invoice",
  "payment",
  "stock_movement",
  "customer",
  "product",
  "menu_item",
  "menu_category",
  "table",
  "cash_tx",
  "shift_closure",
  "setting",
  "location",
  "location_access",
  "role_permission",
  "department",
  "list",
  "purchase_order",
  "purchase_order_item",
  "restaurant_order",
  "restaurant_order_item",
] as const;

export type OutboxEntity = (typeof OUTBOX_ENTITIES)[number];

import type { TableStatus } from "./types";

/** Human-friendly labels for the order lifecycle shown on the floor and in the kitchen. */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  open: "Order open",
  sent: "In kitchen",
  preparing: "Preparing",
  ready: "Ready to serve",
  served: "Awaiting payment",
  paid: "Paid",
  cancelled: "Cancelled",
};

export function orderStatusLabel(status: string | null | undefined): string {
  if (!status) return "No order";
  return ORDER_STATUS_LABELS[status] ?? status.charAt(0).toUpperCase() + status.slice(1);
}

export function isOrderReady(status: string | null | undefined): boolean {
  return status === "ready";
}

/** Short, action-oriented hint for a table with no active order. */
export function emptyTableHint(status: TableStatus): string {
  if (status === "cleaning") return "Needs cleaning";
  if (status === "reserved") return "Reserved";
  if (status === "occupied") return "In service";
  return "Ready for service";
}

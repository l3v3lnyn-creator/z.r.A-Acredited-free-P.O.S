import type { ZraInvoice } from "./types";

export interface ShiftCashInput {
  openingFloat: number;
  cashSales: number;
  payIn: number;
  payOut: number;
  expenses: number;
  countedCash: number;
}

export interface ShiftCashTotals {
  expectedCash: number;
  variance: number;
  overShort: "over" | "short" | "balanced";
}

const round2 = (n: number) => Number(n.toFixed(2));

/**
 * What the drawer should hold at the end of a shift.
 *
 * Expected = opening float + cash taken + pay-ins - pay-outs - expenses.
 * Variance = counted - expected, so a positive number is over and a negative
 * number is short. Anything under half a cent is balanced.
 */
export function shiftCashTotals(input: ShiftCashInput): ShiftCashTotals {
  const expectedCash = round2(
    input.openingFloat + input.cashSales + input.payIn - input.payOut - input.expenses,
  );
  const variance = round2(input.countedCash - expectedCash);
  const overShort: ShiftCashTotals["overShort"] =
    Math.abs(variance) < 0.005 ? "balanced" : variance > 0 ? "over" : "short";
  return { expectedCash, variance, overShort };
}

/** Human label for a drawer variance: OVER, SHORT or BALANCED. */
export function varianceLabel(variance: number): "OVER" | "SHORT" | "BALANCED" {
  if (Math.abs(variance) < 0.005) return "BALANCED";
  return variance > 0 ? "OVER" : "SHORT";
}

/**
 * The cash part of one invoice.
 *
 * Split and single-method sales carry a `payments` breakdown; only the cash
 * tenders touch the drawer. Invoices written before the breakdown existed have
 * no payments, and were cash sales, so their total is used. A refund reduces
 * the cash instead of adding to it.
 */
export function invoiceCash(invoice: Pick<ZraInvoice, "payments" | "tot_amt" | "refund">): number {
  const sign = invoice.refund ? -1 : 1;
  const payments = invoice.payments ?? [];
  if (payments.length > 0) {
    const cash = payments
      .filter((payment) => payment.method === "cash")
      .reduce((sum, payment) => sum + Number(payment.amount), 0);
    return round2(sign * cash);
  }
  return round2(sign * Number(invoice.tot_amt ?? 0));
}

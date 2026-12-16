import type { VatCategory, ZraProduct } from "./types";
import { lineNet, lineTax, lineTaxable, round2 } from "./money";

/** A line in the point-of-sale cart. */
export interface CartLine {
  product: ZraProduct;
  qty: number;
  /** Manual unit price, before any percentage discount. */
  price?: number;
  /** Percentage taken off the price above (or the list price). */
  discountPercent?: number;
}

const clampPercent = (value: number | undefined): number =>
  Math.min(100, Math.max(0, Number.isFinite(value) ? (value as number) : 0));

/**
 * Effective unit price for a cart line, incorporating a manual price override,
 * the line's own percentage discount, and an optional whole-sale discount.
 *
 * The sale-level percentage stacks on top of the line discount, so 10% off the
 * sale after 10% off the line leaves 81% of the list price.
 */
export function cartUnitPrice(line: CartLine, saleDiscountPercent = 0): number {
  const base = line.price ?? line.product.selling_incl;
  const lineDiscount = clampPercent(line.discountPercent);
  const saleDiscount = clampPercent(saleDiscountPercent);
  return round2(base * (1 - lineDiscount / 100) * (1 - saleDiscount / 100));
}

/** Total reduction from the product's list price, for reporting and ZRA. */
export function cartDiscountPercent(line: CartLine, saleDiscountPercent = 0): number {
  const original = Number(line.product.selling_incl);
  if (!(original > 0)) return 0;
  return round2(Math.max(0, (1 - cartUnitPrice(line, saleDiscountPercent) / original) * 100));
}

export interface CartTotals {
  gross: number;
  taxable: number;
  tax: number;
  listGross: number;
  savings: number;
}

/**
 * Compute aggregate totals for a cart.
 * - gross: sum of effective line prices (after discount/override) × qty
 * - taxable: taxable portion of gross
 * - tax: VAT amount
 * - listGross: sum of original list prices × qty (before any discount)
 * - savings: listGross - gross (total discount given)
 */
export function computeTotals(cart: CartLine[], saleDiscountPercent = 0): CartTotals {
  let gross = 0;
  let taxable = 0;
  let tax = 0;
  let listGross = 0;
  for (const l of cart) {
    const unit = cartUnitPrice(l, saleDiscountPercent);
    listGross += lineNet(l.product.selling_incl, l.qty);
    gross += lineNet(unit, l.qty);
    taxable += lineTaxable(unit, l.qty, l.product.vat_cat);
    tax += lineTax(unit, l.qty, l.product.vat_cat);
  }
  return {
    gross: round2(gross),
    taxable: round2(taxable),
    tax: round2(tax),
    listGross: round2(listGross),
    savings: round2(Math.max(0, listGross - gross)),
  };
}

/**
 * Calculate totals for a set of lines (used for invoices, orders, etc.)
 * where lines already have `unit_price` stored (the effective price).
 */
export interface LineWithTotals {
  unit_price: number;
  qty: number;
  vat_cat: string;
}

export interface InvoiceTotals {
  subtotal: number;
  taxable: number;
  tax: number;
  total: number;
}

export function sumLines(lines: LineWithTotals[]): InvoiceTotals {
  let subtotal = 0;
  let taxable = 0;
  let tax = 0;
  for (const l of lines) {
    subtotal += lineNet(l.unit_price, l.qty);
    taxable += lineTaxable(l.unit_price, l.qty, l.vat_cat as VatCategory);
    tax += lineTax(l.unit_price, l.qty, l.vat_cat as VatCategory);
  }
  return {
    subtotal: round2(subtotal),
    taxable: round2(taxable),
    tax: round2(tax),
    total: round2(subtotal),
  };
}

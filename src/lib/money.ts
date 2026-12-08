import type { VatCategory } from "./types";

export const VAT_RATE: Record<VatCategory, number> = {
  STANDARD_RATED: 0.16, ZERO_RATED: 0, EXEMPT: 0, NOT_TAXABLE: 0,
};

/** Human-readable labels for the stored VAT enum (never show the raw value). */
export const VAT_LABELS: Record<VatCategory, string> = {
  STANDARD_RATED: "Standard rated",
  ZERO_RATED: "Zero rated",
  EXEMPT: "Exempt",
  NOT_TAXABLE: "Not taxable",
};

export function vatLabel(category: VatCategory | string | null | undefined): string {
  if (!category) return VAT_LABELS.STANDARD_RATED;
  return VAT_LABELS[category as VatCategory] ?? VAT_LABELS.STANDARD_RATED;
}

export function formatMoney(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  return `ZMW ${v.toLocaleString("en-ZM", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function lineNet(sellingIncl: number, qty: number): number { return sellingIncl * qty; }
export function lineTax(sellingIncl: number, qty: number, vat: VatCategory): number {
  const rate = VAT_RATE[vat];
  if (rate === 0) return 0;
  return lineNet(sellingIncl, qty) - lineNet(sellingIncl, qty) / (1 + rate);
}
export function lineTaxable(sellingIncl: number, qty: number, vat: VatCategory): number {
  const rate = VAT_RATE[vat];
  if (rate === 0) return lineNet(sellingIncl, qty);
  return lineNet(sellingIncl, qty) / (1 + rate);
}
export function genLocalId(): string { return crypto.randomUUID(); }

/**
 * Round to 2 decimal places (ZMW precision).
 * Uses decimal scaling with epsilon to handle floating-point edge cases like 1.005.
 */
export function round2(n: number): number {
  const v = Number(n) || 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/** Add two monetary amounts with correct rounding. */
export function addZmw(a: number, b: number): number {
  return round2(a + b);
}

/** Multiply two monetary amounts with correct rounding. */
export function mulZmw(a: number, b: number): number {
  return round2(a * b);
}

/** Divide two monetary amounts with correct rounding. */
export function divZmw(a: number, b: number): number {
  if (b === 0) return 0;
  return round2(a / b);
}

/**
 * Allocate a total amount proportionally across weights.
 * Returns an array that sums exactly to the total (no lost cents).
 */
export function allocZmw(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum === 0) return weights.map(() => 0);

  // First pass: floor each share
  const shares = weights.map((w) => round2((total * w) / sum));
  const allocated = shares.reduce((a, b) => a + b, 0);
  const diff = round2(total - allocated);

  // Distribute remaining cents to the largest shares
  if (diff !== 0) {
    const order = weights
      .map((w, i) => ({ i, w }))
      .sort((a, b) => b.w - a.w);
    for (let k = 0; k < Math.abs(diff); k++) {
      const idx = order[k % order.length].i;
      shares[idx] = round2(shares[idx] + (diff > 0 ? 0.01 : -0.01));
    }
  }
  return shares;
}


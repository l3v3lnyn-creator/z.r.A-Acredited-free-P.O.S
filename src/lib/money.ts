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

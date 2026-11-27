import { parseCSV } from "./csv";
import type { OrderCourse, VatCategory } from "./types";

export type SpreadsheetRow = Record<string, string>;

export function normalizeSpreadsheetKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Read the first worksheet of an Excel workbook, or the only sheet in a CSV.
 * All values are returned as trimmed strings so both formats can share the
 * same import pipeline.
 */
export async function readSpreadsheet(file: File): Promise<SpreadsheetRow[]> {
  if (/\.(xlsx|xls)$/i.test(file.name)) {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new Error("The workbook does not contain any sheets.");
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
    return rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, value == null ? "" : String(value).trim()]),
    ));
  }

  return parseCSV(await file.text());
}

/**
 * Convert headings such as "Item Name", "item-name" and "ITEM_NAME" into the
 * canonical keys used by the import forms.
 */
export function mapSpreadsheetRows(rows: SpreadsheetRow[], aliases: Record<string, string>): SpreadsheetRow[] {
  return rows.map((row) => {
    const mappedRow: SpreadsheetRow = {};
    for (const [key, value] of Object.entries(row)) {
      const normalized = normalizeSpreadsheetKey(key);
      const target = aliases[normalized] ?? normalized;
      if (mappedRow[target] === undefined) mappedRow[target] = value;
    }
    return mappedRow;
  });
}

export async function downloadXlsx(
  filename: string,
  sheetName: string,
  rows: Record<string, unknown>[],
  headers?: string[],
): Promise<void> {
  const XLSX = await import("xlsx");
  const columns = headers ?? Object.keys(rows[0] ?? {});
  const worksheet = XLSX.utils.json_to_sheet(rows, { header: columns });

  worksheet["!cols"] = columns.map((column) => {
    const widest = rows
      .slice(0, 200)
      .reduce((width, row) => Math.max(width, String(row[column] ?? "").length), column.length);
    return { wch: Math.min(48, Math.max(10, widest + 2)) };
  });

  if (rows.length > 0 && columns.length > 0) {
    worksheet["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: rows.length, c: columns.length - 1 },
      }),
    };
  }

  const workbook = XLSX.utils.book_new();
  const safeSheetName = sheetName.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Sheet1";
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName);

  const data = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  const blob = new Blob([data as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function hasSpreadsheetColumn(row: SpreadsheetRow, column: string): boolean {
  return Object.prototype.hasOwnProperty.call(row, column);
}

export function parseSpreadsheetNumber(value: string | undefined, fallback: number): number {
  const cleaned = String(value ?? "").replace(/[^0-9.,+-]/g, "").replace(/,/g, "");
  if (!cleaned || cleaned === "-" || cleaned === "+") return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseSpreadsheetInteger(value: string | undefined, fallback: number): number {
  return Math.round(parseSpreadsheetNumber(value, fallback));
}

export function parseSpreadsheetBoolean(value: string | undefined, fallback: boolean): boolean {
  const normalized = normalizeSpreadsheetKey(value ?? "");
  if (!normalized) return fallback;
  if (["yes", "y", "true", "1", "available", "active", "on", "enabled"].includes(normalized)) return true;
  if (["no", "n", "false", "0", "hidden", "unavailable", "inactive", "off", "disabled", "86d", "86"].includes(normalized)) return false;
  return fallback;
}

export function normalizeVatCategory(value: string | undefined, fallback: VatCategory = "STANDARD_RATED"): VatCategory {
  const normalized = normalizeSpreadsheetKey(value ?? "");
  if (!normalized) return fallback;
  if (normalized.startsWith("standard") || normalized === "a" || normalized === "vatable") return "STANDARD_RATED";
  if (normalized.startsWith("zero") || normalized === "z") return "ZERO_RATED";
  if (normalized.startsWith("exempt") || normalized === "e") return "EXEMPT";
  if (normalized.startsWith("not_tax") || normalized.startsWith("nontax") || normalized === "nt" || normalized === "d") return "NOT_TAXABLE";
  return fallback;
}

export function normalizeOrderCourse(value: string | undefined, fallback: OrderCourse = "none"): OrderCourse {
  const normalized = normalizeSpreadsheetKey(value ?? "");
  if (!normalized) return fallback;
  if (["none", "no_course", "nocourse", "uncategorised", "uncategorized"].includes(normalized)) return "none";
  if (["starter", "starters", "appetiser", "appetizer"].includes(normalized)) return "starter";
  if (["main", "mains", "entree", "main_course"].includes(normalized)) return "main";
  if (["side", "sides", "accompaniment"].includes(normalized)) return "side";
  if (["dessert", "desserts", "sweet", "sweets"].includes(normalized)) return "dessert";
  if (["drink", "drinks", "beverage", "beverages"].includes(normalized)) return "drinks";
  return fallback;
}

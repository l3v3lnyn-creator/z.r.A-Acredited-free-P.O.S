import { useMemo, useState } from "react";

export type SortDirection = "asc" | "desc";

export interface SortState {
  key: string;
  direction: SortDirection;
}

/**
 * Client-side table sorting.
 *
 * Numeric accessors compare as numbers; everything else compares naturally so
 * "PLU 2" comes before "PLU 10". The input array is never mutated.
 */
export function useTableSort<T>(
  rows: T[],
  initial: SortState,
  getValue: (row: T, key: string) => string | number,
): { sorted: T[]; sort: SortState; toggle: (key: string) => void } {
  const [sort, setSort] = useState<SortState>(initial);

  const sorted = useMemo(() => {
    const copy = [...rows];
    copy.sort((a, b) => {
      const left = getValue(a, sort.key);
      const right = getValue(b, sort.key);
      const comparison =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
      return sort.direction === "asc" ? comparison : -comparison;
    });
    return copy;
  }, [rows, sort, getValue]);

  const toggle = (key: string) => {
    setSort((previous) =>
      previous.key === key
        ? { key, direction: previous.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "asc" },
    );
  };

  return { sorted, sort, toggle };
}

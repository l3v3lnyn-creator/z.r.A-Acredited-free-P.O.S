import type { SortState } from "../hooks/useTableSort";

interface SortableThProps {
  label: string;
  sortKey: string;
  sort: SortState;
  onSort: (key: string) => void;
  align?: "left" | "right";
  className?: string;
}

/**
 * A column header that sorts its table.
 *
 * `aria-sort` lives on the `th` so screen readers announce the active column
 * and direction; the arrow is decorative.
 */
export function SortableTh({ label, sortKey, sort, onSort, align = "left", className = "" }: SortableThProps) {
  const active = sort.key === sortKey;
  const ariaSort = active ? (sort.direction === "asc" ? "ascending" : "descending") : "none";

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`px-4 py-2 font-medium ${align === "right" ? "text-right" : "text-left"} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`group inline-flex items-center gap-1 rounded transition hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${active ? "text-ink-900" : ""}`}
      >
        {label}
        <span
          aria-hidden="true"
          className={`text-[9px] ${active ? "opacity-100" : "opacity-40 group-hover:opacity-70"}`}
        >
          {active ? (sort.direction === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}

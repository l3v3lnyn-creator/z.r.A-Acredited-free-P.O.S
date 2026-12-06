# Data Tables Implementation Plan (Phase 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make the Receipts and Products tables behave like real data tables: click-to-sort columns with correct `aria-sort`, a sticky header, and tabular figures so money columns line up.

**Architecture:** One small generic hook (`useTableSort`) and one presentational header cell (`SortableTh`) shared by both tables. No new dependency, no data-model change. The Products mobile card list keeps working; it renders the same sorted array.

**Tech Stack:** React 18, TypeScript, Tailwind, Playwright E2E.

**Spec:** Phase 2 of the ordered list agreed in chat: "DataTable on Receipts and Products + tabular numbers".

## Global Constraints

- Works offline; sorting is client-side over already-loaded rows.
- `npx tsc -b --force` must exit 0.
- Dark mode contrast must stay clean (`dark-mode.spec.ts` reports 0 findings).
- Sorting must never mutate the caller's array.
- Numeric columns sort numerically, text columns case-insensitively and naturally (PLU `2` before `10`).
- Every task starts with a failing E2E test.

## Review Focus

1. `aria-sort` must be on the `th`, and only one column may be sorted at a time.
2. Toggling a new column starts ascending; toggling the active column flips direction.
3. Numeric sort must use numbers, not formatted strings (`ZMW 9.00` < `ZMW 10.00`).
4. Mobile product cards must follow the same order as the desktop table.
5. Tabular figures must not break the display font on headings.

---

### Task 1: Sort hook and header cell

**Files:**
- Create: `src/hooks/useTableSort.ts`
- Create: `src/components/SortableTh.tsx`
- Test: `e2e/data-tables.spec.ts`

**Interfaces:**
- `useTableSort<T>(rows: T[], initial: SortState, getValue: (row: T, key: string) => string | number): { sorted: T[]; sort: SortState; toggle: (key: string) => void }`
- `SortState = { key: string; direction: "asc" | "desc" }`
- `SortableTh({ label, sortKey, sort, onSort, align?, className? })`

- [ ] **Step 1: Write the failing Products sort test** in `e2e/data-tables.spec.ts` (sign in, open Products, click the `Price` column header twice, assert `aria-sort` and numeric ordering both ways).
- [ ] **Step 2: Run it and confirm it fails** because the header is not a sort button.
- [ ] **Step 3: Implement the hook and header cell** exactly as above.
- [ ] **Step 4: Wire Products** — default sort name ascending, sortable Name/PLU/Barcode/Dept/Price/Stock, use the sorted array for the table and the mobile cards.
- [ ] **Step 5: Run the test, then `npx tsc -b --force`.**
- [ ] **Step 6: Commit** `feat: add sortable product table`.

### Task 2: Receipts table

**Files:**
- Modify: `src/views/ReceiptsReport.tsx`
- Test: `e2e/data-tables.spec.ts`

- [ ] **Step 1: Write the failing Receipts test** — create two products (5.00 and 25.00), sell both, open Management → Receipts, sort by Total ascending, assert the total column is non-decreasing and 5.00 precedes 25.00; sort descending, assert non-increasing.
- [ ] **Step 2: Run it and confirm it fails** (headers not sortable).
- [ ] **Step 3: Implement** default date descending, sortable Date/Receipt/Cashier/Customer/Total/Status, sticky header, and `tabular-nums` on the total column and summary counters.
- [ ] **Step 4: Run the test, then `npx tsc -b --force`.**
- [ ] **Step 5: Commit** `feat: add sortable receipt table`.

### Task 3: Tabular figures sweep

**Files:**
- Modify: `src/index.css` (or the Tailwind entry stylesheet)
- Test: existing `dark-mode.spec.ts` + visual assertion via computed style in `data-tables.spec.ts`

- [ ] **Step 1: Add a failing assertion** that a money cell computes `font-variant-numeric: tabular-nums`.
- [ ] **Step 2: Run it and confirm it fails.**
- [ ] **Step 3: Add `font-variant-numeric: tabular-nums` on `html`** so every money and count cell aligns without touching dozens of components.
- [ ] **Step 4: Run the test, `npx tsc -b --force`, and the dark-mode spec.**
- [ ] **Step 5: Commit** `feat: use tabular figures for money`.

### Task 4: Verification

- [ ] Full Playwright suite green; `npx tsc -b --force` exit 0.
- [ ] Push to `origin master`.

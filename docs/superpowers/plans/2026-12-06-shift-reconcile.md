# Cash Reconciliation and Close Shift (Phase 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** The cashier can reconcile the drawer at the end of a shift â€” opening float, expected cash, counted cash, over/short â€” and close the shift with a record that survives offline and syncs later.

**Architecture:** Reconciliation is computed from the invoices and cash movements already loaded for the Shift Report, plus two inputs (opening float, counted cash). Closing a shift writes a `LocalShiftClosure` to Dexie and queues a `shift_closure` outbox op, so it works with no network and uploads on reconnect. The server gets an additive `shift_closures` table and a `sync_apply_op_v8` that upserts it, keeping v7 for invoices.

**Tech Stack:** React 18, TypeScript, Dexie, Tailwind, Playwright, Supabase SQL migrations.

**Spec:** the agreed UI improvement order, phase 4 (cash reconciliation close-shift). Phase 3's split-tender breakdown (`payments`) is the input that makes cash sales accurate.

## Global Constraints

- Works offline: closing a shift never waits for the network.
- Money is rounded to 2 dp and rendered with `formatMoney` (`ZMW 9.99`).
- A variance of less than 0.005 is `balanced`; otherwise `over` or `short`.
- Single-method sales now also store a one-entry `payments` breakdown; a receipt says "Split payment" only when there is more than one tender.
- Legacy invoices with no `payments` are treated as cash (they predate the breakdown).
- `npx tsc -b --force` exit 0; dark-mode contrast 0 findings.

## Review Focus

1. A refund must reduce cash sales, not add to them.
2. A card-only sale must not inflate expected cash.
3. Closing the same shift twice must create two distinct records, not overwrite one.
4. A closure made offline must still be in the history after a reload and must upload once.
5. The close button must stay disabled while counted cash is blank or negative.

Each of these is pinned by a test below: 1â€“2 in Task 1, 3 and 5 in Task 2, 4 in Tasks 2â€“3.

---

### Task 1: Shift cash math and the reconciliation panel

**Files:**
- Create: `src/lib/shift.ts`
- Modify: `src/lib/repo/invoices.ts:55-107` (store a one-entry breakdown for single-method sales)
- Modify: `src/components/ReceiptModal.tsx:152` (split label only when more than one tender)
- Modify: `src/views/ManagementView.tsx:802-900` (`ShiftReport` reconciliation section)
- Test: `e2e/shift-reconcile.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ShiftCashInput {
    openingFloat: number; cashSales: number; payIn: number; payOut: number;
    expenses: number; countedCash: number;
  }
  export interface ShiftCashTotals {
    expectedCash: number; variance: number;
    overShort: "over" | "short" | "balanced";
  }
  export function shiftCashTotals(input: ShiftCashInput): ShiftCashTotals;
  export function invoiceCash(invoice: Pick<ZraInvoice, "payments" | "tot_amt" | "refund">): number;
  ```
- Consumes: `ZraInvoice.payments` from phase 3.

- [x] **Step 1: Write the failing test**

```ts
// e2e/shift-reconcile.spec.ts
// The tests use their own dates and rows so sales from the rest of the suite
// cannot move the expected cash figure.
const DAY_A = "2031-05-05";
const DAY_B = "2031-05-06";
const DAY_C = "2031-05-07";
const DAY_D = "2031-05-08";

test.beforeAll(async () => {
  await managementQuery(`
    delete from public.zra_invoices where localid like 'e2e-shift-%';
    delete from public.cash_transactions where description like 'e2e-shift-%';
  `);
});

test.afterAll(async () => {
  await managementQuery(`
    delete from public.zra_invoices where localid like 'e2e-shift-%';
    delete from public.cash_transactions where description like 'e2e-shift-%';
  `);
});

test("expected cash follows float, cash sales, refunds and pay-outs", async ({ page }) => {
  await managementQuery(`
    insert into public.zra_invoices
      (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
    values
      ('54f24e3d-90ec-4443-9b57-a44073f17769', 'e2e-shift-cash', '',
       'E2E Run', '[]'::jsonb, 10.00,
       '[{"method":"cash","amount":10.00}]'::jsonb, false, '${DAY_A}T09:00:00Z'),
      ('54f24e3d-90ec-4443-9b57-a44073f17769', 'e2e-shift-card', '',
       'E2E Run', '[]'::jsonb, 10.00,
       '[{"method":"card","amount":10.00}]'::jsonb, false, '${DAY_A}T09:05:00Z'),
      ('54f24e3d-90ec-4443-9b57-a44073f17769', 'e2e-shift-refund', '',
       'E2E Run', '[]'::jsonb, 5.00,
       '[{"method":"cash","amount":5.00}]'::jsonb, true, '${DAY_A}T09:10:00Z');
    insert into public.cash_transactions
      (store_id, type, amount, category, description, created_at)
    values
      ('54f24e3d-90ec-4443-9b57-a44073f17769', 'pay_out', 3.00,
       'float', 'e2e-shift-payout', '${DAY_A}T09:15:00Z');
  `);

  await signIn(page, "Management");
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(DAY_A);
  await page.getByLabel("Opening float").fill("100.00");
  await page.getByLabel("Counted cash").fill("102.00");

  // 100 float + (10 cash - 5 refund) - 3 pay out = 102.
  await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 102.00");
  await expect(page.getByText("Variance").locator("..")).toContainText("ZMW 0.00");
  await expect(page.getByText("Balanced", { exact: true })).toBeVisible();

  await page.getByLabel("Counted cash").fill("97.00");
  await expect(page.getByText("Variance").locator("..")).toContainText("ZMW -5.00");
  await expect(page.getByText("Short", { exact: true })).toBeVisible();
});
```

- [x] **Step 2: Run it and watch it fail**

Run: `npx playwright test e2e/shift-reconcile.spec.ts --reporter=list`
Expected: FAIL â€” `Opening float` not found.

- [x] **Step 3: Implement `src/lib/shift.ts`**

`expectedCash = openingFloat + cashSales + payIn - payOut - expenses`, rounded to 2 dp. `variance = countedCash - expectedCash`, rounded. `overShort` is `balanced` when `Math.abs(variance) < 0.005`, else `over` when positive, `short` when negative. `invoiceCash` sums `payments` with `method === "cash"`; when `payments` is empty it falls back to `tot_amt`; multiply by `-1` when `refund` is true.

- [x] **Step 4: Store a one-entry breakdown for single-method sales**

In `createSale`, compute `paidNow` before the `payments` constant. When `input.payments` is empty and `paidNow > 0`, set `payments = [{ method: input.paymentMethod === "credit" ? "cash" : input.paymentMethod, amount: Number(paidNow.toFixed(2)) }]`. Keep `null` when nothing was paid.

- [x] **Step 5: Add the reconciliation section to `ShiftReport`**

In `ShiftReport`, add `openingFloat` (default `"0.00"`) and `countedCash` (default `""`) state. Compute `cashSales = shiftSales.reduce((s, i) => s + invoiceCash(i), 0)` and `totals = shiftCashTotals({ openingFloat: Number(openingFloat) || 0, cashSales, payIn, payOut, expenses, countedCash: Number(countedCash) || 0 })`. Render two labelled inputs (`Opening float`, `Counted cash`) and three stat cards: `Expected cash`, `Counted cash`, `Variance` with sub text `Balanced` / `Over` / `Short`. Do not add the close button yet.

- [x] **Step 6: Run the test to verify it passes**

Run: `npx playwright test e2e/shift-reconcile.spec.ts --reporter=list`
Expected: PASS.

- [x] **Step 7: Verify types and commit**

Run: `npx tsc -b --force`
```bash
git add src/lib/shift.ts src/lib/repo/invoices.ts src/components/ReceiptModal.tsx src/views/ManagementView.tsx e2e/shift-reconcile.spec.ts
git commit -m "feat: reconcile shift cash"
```

---

### Task 2: Close a shift and keep the record

**Files:**
- Modify: `src/lib/db.ts` (v12 `shift_closures`, `LocalShiftClosure`)
- Create: `src/lib/repo/shifts.ts`
- Create: `src/hooks/useShiftClosures.ts`
- Modify: `src/lib/sync/entities.ts` (add `"shift_closure"`)
- Modify: `src/views/ManagementView.tsx` (close button, confirmation, history)
- Test: `e2e/shift-reconcile.spec.ts`

**Interfaces:**
- Consumes: `shiftCashTotals`, `invoiceCash`, and the reconciliation state from Task 1.
- Produces:
  ```ts
  export interface LocalShiftClosure {
    id: string; store_id: string; location_id: string | null;
    cashier_name: string; shift_date: string; opened_at: string; closed_at: string;
    opening_float: number; cash_sales: number; pay_in: number; pay_out: number;
    expenses: number; expected_cash: number; counted_cash: number;
    variance: number; note: string | null; sync_state: SyncState; updated_at: string;
  }
  export async function closeShift(storeId: string, input: Omit<LocalShiftClosure, "id" | "sync_state" | "updated_at">): Promise<LocalShiftClosure>;
  export async function listShiftClosures(storeId: string, locationId: string | null): Promise<LocalShiftClosure[]>;
  ```

- [x] **Step 1: Write the failing test**

```ts
test("closing a shift records the variance and survives a reload", async ({ page }) => {
  await managementQuery(`
    insert into public.zra_invoices
      (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
    values
      ('54f24e3d-90ec-4443-9b57-a44073f17769', 'e2e-shift-day-b', '',
       'E2E Run', '[]'::jsonb, 10.00,
       '[{"method":"cash","amount":10.00}]'::jsonb, false, '${DAY_B}T09:00:00Z');
  `);

  await signIn(page, "Management");
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(DAY_B);
  await page.getByLabel("Opening float").fill("100.00");
  await page.getByLabel("Counted cash").fill("107.00");
  await page.getByRole("button", { name: "Close shift", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
  await expect(page.locator(".toast-stack").getByText(/shift closed/i)).toBeVisible();

  const history = page.getByRole("list", { name: "Closed shifts" });
  await expect(history.getByText("ZMW 107.00")).toBeVisible();
  await expect(history.getByText("ZMW -3.00")).toBeVisible();

  await page.reload();
  await page.locator('button[aria-label="Management"]').click();
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(DAY_B);
  await expect(page.getByRole("list", { name: "Closed shifts" }).getByText("ZMW -3.00")).toBeVisible();
});

test("close needs a counted amount and closing twice keeps both records", async ({ page }) => {
  await signIn(page, "Management");
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(DAY_C);

  const close = page.getByRole("button", { name: "Close shift", exact: true });
  await expect(close).toBeDisabled();
  await page.getByLabel("Counted cash").fill("-1");
  await expect(close).toBeDisabled();
  await page.getByLabel("Counted cash").fill("105.00");
  await expect(close).toBeEnabled();

  for (let i = 1; i <= 2; i++) {
    await close.click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
    await expect(page.getByRole("list", { name: "Closed shifts" }).getByRole("listitem")).toHaveCount(i);
  }
});
```

- [x] **Step 2: Run it and watch it fail**

Run: `npx playwright test e2e/shift-reconcile.spec.ts --reporter=list`
Expected: FAIL â€” `Close shift` not found.

- [x] **Step 3: Add the Dexie table and entity**

Add `shift_closures` to the `db.ts` schema at version 12 with index `"id, store_id, shift_date, [store_id+shift_date]"`, and add `"shift_closure"` to `OUTBOX_ENTITIES`.

- [x] **Step 4: Implement the repo and hook**

`closeShift` writes the row with `sync_state: "pending"`, enqueues `makeOp({ entity: "shift_closure", entityId: row.id, op: "insert", payload: { ...row, created_at_client: row.closed_at } })`, and calls `void noteLocalWrite(storeId)`. `listShiftClosures` filters by store and optional location and sorts `closed_at` descending. `useShiftClosures(storeId, locationId)` returns `{ closures, reload }`.

- [x] **Step 5: Add the close flow and history**

Add a `Close shift` button next to the reconciliation cards, disabled unless `countedCash.trim() !== ""` and `Number(countedCash) >= 0`. Clicking opens a confirmation `Modal` (title `Close shift`) summarising expected, counted and variance; `Confirm close` calls `closeShift` with `shift_date: shiftDate`, `cashier_name: cashier === "all" ? "All cashiers" : cashier`, the shift's `opened_at` (earliest sale time or start of day), `closed_at: new Date().toISOString()`, then `reload()`, closes the modal and toasts `Shift closed`. Render a `ul` with `aria-label="Closed shifts"` showing time, counted and variance; empty state `No shifts closed yet`.

- [x] **Step 6: Run the test to verify it passes**

Run: `npx playwright test e2e/shift-reconcile.spec.ts --reporter=list`
Expected: PASS (both tests).

- [x] **Step 7: Verify types and commit**

Run: `npx tsc -b --force`
```bash
git add src/lib/db.ts src/lib/repo/shifts.ts src/hooks/useShiftClosures.ts src/lib/sync/entities.ts src/views/ManagementView.tsx e2e/shift-reconcile.spec.ts
git commit -m "feat: close and record shifts"
```

---

### Task 3: Upload closures when the network returns

**Files:**
- Create: `supabase/migrations/20261206130000_shift_closures.sql`
- Test: `e2e/shift-reconcile.spec.ts`

**Interfaces:**
- Consumes: the `shift_closure` outbox payload from Task 2.
- Produces: `public.shift_closures` and `public.sync_apply_op_v8(jsonb, uuid, text)`.

- [x] **Step 1: Write the failing offline test**

Extend the spec's `afterAll` to also delete the test closures once the table exists:

```sql
delete from public.shift_closures where shift_date in ('2031-05-05', '2031-05-06', '2031-05-07', '2031-05-08');
```

```ts
test("a shift closed offline uploads when the network returns", async ({ page }) => {
  await managementQuery(`
    insert into public.zra_invoices
      (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
    values
      ('54f24e3d-90ec-4443-9b57-a44073f17769', 'e2e-shift-day-d', '', 'E2E Run',
       '[]'::jsonb, 10.00, '[{"method":"cash","amount":10.00}]'::jsonb, false,
       '${DAY_D}T09:00:00Z');
  `);

  await signIn(page, "Management");
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(DAY_D);
  await page.getByLabel("Opening float").fill("100.00");
  await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 110.00");

  await page.route("**/rest/v1/**", (r) => r.abort());
  await page.route("**/auth/v1/**", (r) => r.abort());
  await page.getByLabel("Counted cash").fill("105.00");
  await page.getByRole("button", { name: "Close shift", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
  await expect(page.getByRole("list", { name: "Closed shifts" }).getByText("ZMW -5.00")).toBeVisible();

  await page.unroute("**/rest/v1/**");
  await page.unroute("**/auth/v1/**");
  await expect.poll(async () => {
    const rows = await managementQuery(
      `select count(*)::int as n from public.shift_closures
       where shift_date = '${DAY_D}' and variance = -5.00;`,
    ) as Array<{ n: number }>;
    return rows?.[0]?.n ?? 0;
  }, { timeout: 60_000, intervals: [1_000, 2_000, 3_000] }).toBeGreaterThan(0);
});
```

- [x] **Step 2: Run it and watch it fail**

Run: `npx playwright test e2e/shift-reconcile.spec.ts --reporter=list`
Expected: FAIL â€” the poll stays at 0 because the table does not exist.

- [x] **Step 3: Write the migration**

Create `shift_closures` (`id uuid primary key`, `store_id uuid not null references stores`, `location_id uuid`, `cashier_name text`, `shift_date date`, `opened_at timestamptz`, `closed_at timestamptz`, `opening_float/cash_sales/pay_in/pay_out/expenses/expected_cash/counted_cash/variance numeric not null default 0`, `note text`, `created_at timestamptz default now()`, `updated_at timestamptz default now()`). Enable RLS and add a select policy for store members. Then create `sync_apply_op_v8`: when `entity = 'shift_closure'` and `op = 'insert'`, upsert on `id` with the payload values; otherwise `return public.sync_apply_op_v7(...)`. Recreate `sync_push` to call `v8` (same body as phase 3's migration), and grant execute to `authenticated`.

- [x] **Step 4: Apply the migration**

Run: `node C:\Users\CHOLAR\AppData\Local\Temp\opencode\q.mjs supabase\migrations\20261206130000_shift_closures.sql`
Expected: `201`.

- [x] **Step 5: Run the test to verify it passes**

Run: `npx playwright test e2e/shift-reconcile.spec.ts --reporter=list`
Expected: PASS (three tests).

- [x] **Step 6: Commit**

```bash
git add supabase/migrations/20261206130000_shift_closures.sql e2e/shift-reconcile.spec.ts
git commit -m "feat: sync shift closures"
```

---

### Task 4: Verification

- [x] **Step 1: Full suite**

Run: `$env:E2E_EMAIL='e2e.run@lusaka.test'; $env:E2E_PASSWORD='E2eLusaka2026!'; npx playwright test --reporter=list`
Expected: all tests pass, dark-mode contrast findings `0`.

- [x] **Step 2: Type check**

Run: `npx tsc -b --force`
Expected: exit 0.

- [x] **Step 3: Push and ledger**

```bash
git push origin master
```
Append `Phase 4: complete (reconciliation, close shift, sync; shift-reconcile.spec -> 3 passed)` to `.superpowers/sdd/2026-12-06-register-speed/progress.md`.

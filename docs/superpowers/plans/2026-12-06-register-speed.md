# Register Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the register faster for a cashier: one-tap quick keys, keyboard shortcuts, and practical cash-note buttons with change due.

**Architecture:** Three small, independent UI units on top of the existing register: a `useQuickKeys` hook that ranks products from the last 30 days of local invoices, a `useRegisterShortcuts` hook for F2/F8/`?`, and changes inside the existing `CheckoutModal` for F4 and fixed cash notes. No data-model or sync changes.

**Tech Stack:** React 18, TypeScript, Tailwind, Dexie, Playwright E2E.

**Spec:** This plan implements phase 1 of the ordered list agreed in chat: "Shortcuts + quick-keys + denominations/change". Phases 2–5 get their own plans.

## Global Constraints

- Everything must work offline; quick keys read Dexie only.
- `npx tsc -b --force` must exit 0 (`noUnusedLocals`/`noUnusedParameters` on).
- Dark mode: any new text/button must keep WCAG contrast; existing `dark-mode.spec.ts` sweeps must stay green.
- Shortcuts must never fire while the cashier is typing in an input, textarea, select or contenteditable.
- No whole-file rewrites; small edits, re-run `tsc` after each task.
- Every task starts with a failing E2E test.

## Review Focus

1. Scanner wedge vs shortcuts: F2/F8/`?` must not corrupt or be swallowed by the search field or cash input.
2. F4 key repeat: holding or double-tapping F4 must never create two sales.
3. Quick keys: archived or deleted products must never appear; an empty catalogue must render no strip.
4. Cash notes: a note below the amount due must keep Confirm disabled; change must be exact to 2 dp.
5. Dark mode: new quick-key chips, help modal and cash-note chips must stay legible.

---

### Task 1: Quick keys strip

**Files:**
- Create: `src/hooks/useQuickKeys.ts`
- Modify: `src/views/RegisterView.tsx`
- Test: `e2e/register-speed.spec.ts`

**Interfaces:**
- Produces: `useQuickKeys(storeId: string | null, products: ZraProduct[], limit = 6): ZraProduct[]`
- Consumes: `db.invoices` (`LocalInvoice[]`, fields `store_id`, `created_at`, `lines[].plu`, `lines[].qty`).

- [ ] **Step 1: Write the failing test**

```ts
test("quick keys add a top product with one tap", async ({ page }) => {
  await signIn(page, "Register");
  const region = page.getByRole("region", { name: "Quick keys" });
  await expect(region).toBeVisible();
  const first = region.getByRole("button").first();
  const label = await first.getAttribute("aria-label");
  expect(label).toMatch(/^Quick add /);
  const name = label!.replace("Quick add ", "");
  await first.click();
  await expect(page.getByLabel(`Quantity for ${name}`, { exact: true })).toHaveValue("1");
});
```

- [ ] **Step 2: Run it and confirm it fails** because no "Quick keys" region exists.
- [ ] **Step 3: Implement `useQuickKeys`** — read invoices for the store, keep the last 30 days, count `qty` per `plu`, map to non-archived products, then fill up to `limit` from `products` order. Return `[]` when there is no store or no products.
- [ ] **Step 4: Render the strip** in `RegisterView` above the product grid: `<section aria-label="Quick keys">` with one `btn-outline` per product, `aria-label={"Quick add " + p.name}`, `onClick={() => addToCart(p)}`.
- [ ] **Step 5: Run the test, then `npx tsc -b --force`.**
- [ ] **Step 6: Commit** `feat: add register quick keys`.

### Task 2: Keyboard shortcuts

**Files:**
- Create: `src/hooks/useRegisterShortcuts.ts`
- Modify: `src/views/RegisterView.tsx`
- Test: `e2e/register-speed.spec.ts`

**Interfaces:**
- Produces: `useRegisterShortcuts({ enabled, onPay, onRemoveFirst, onHelp }): void`
- Keys: `F2` pay, `F8` remove first cart line, `?` (Shift+/) help. All call `preventDefault()`.
- `F2` works even from an input; `F8` and `?` are ignored while typing.

- [ ] **Step 1: Write the failing test**

```ts
test("shortcuts open payment, remove a line and show help", async ({ page }) => {
  await signIn(page, "Register");
  await page.locator("main button.card").first().click();
  await page.locator("main button.card").nth(1).click();
  await expect(page.locator("main aside li")).toHaveCount(2);
  await page.keyboard.press("F8");
  await expect(page.locator("main aside li")).toHaveCount(1);
  await page.keyboard.press("F2");
  await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Complete sale" })).toBeHidden();
  await page.keyboard.press("Shift+/");
  await expect(page.getByRole("heading", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
});
```

- [ ] **Step 2: Run it and confirm it fails** (no shortcut behaviour).
- [ ] **Step 3: Implement the hook** with a `keydown` listener; `isTyping()` checks `INPUT`/`TEXTAREA`/`SELECT`/`isContentEditable`.
- [ ] **Step 4: Wire it in `RegisterView`** with `enabled: !checkoutOpen && !receipt && !scanOpen`; `onPay` opens checkout only when the cart is non-empty; `onRemoveFirst` does `setCart(c => c.slice(1))`; `onHelp` opens a `Modal` titled "Keyboard shortcuts". Add a `?` toolbar button with `aria-label="Keyboard shortcuts"`.
- [ ] **Step 5: Run the test, then `npx tsc -b --force`.**
- [ ] **Step 6: Commit** `feat: add register keyboard shortcuts`.

### Task 3: Cash notes and F4

**Files:**
- Modify: `src/views/RegisterView.tsx` (`CheckoutModal`)
- Test: `e2e/register-speed.spec.ts`

**Interfaces:**
- Cash notes rendered as `K20.00`, `K50.00`, `K100.00`, `K200.00`, `K500.00`, each `>= total`, plus the exact total.
- Tendered input gets `aria-label="Amount tendered"`.
- `F4` submits only when `state === "form"`; a `submittingRef` guards repeats.

- [ ] **Step 1: Write the failing test** (create a 9.99 product first, like `barcode-scan.spec.ts`, and clean it up in `afterAll`).

```ts
test("cash notes fill the tender and F4 completes the sale", async ({ page }) => {
  await signIn(page, "Register");
  await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
  await page.keyboard.press("Enter");
  await page.keyboard.press("F2");
  await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
  await page.getByRole("button", { name: "K20.00", exact: true }).click();
  await expect(page.getByLabel("Amount tendered")).toHaveValue("20.00");
  await expect(page.getByText(/Change due:/)).toContainText("K10.01");
  await page.keyboard.press("F4");
  const dialog = page.getByRole("dialog").filter({ hasText: "Sale completed" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  receiptNo = /T\d+-\d+/.exec(await dialog.innerText())?.[0] ?? "";
  await page.keyboard.press("Escape");
});
```

- [ ] **Step 2: Run it and confirm it fails** (no K20 button / no F4).
- [ ] **Step 3: Implement** the note list, `aria-label`, the always-visible change line, the F4 listener and the `submittingRef` guard.
- [ ] **Step 4: Run the test, then `npx tsc -b --force`.**
- [ ] **Step 5: Commit** `feat: add cash notes and F4 checkout`.

### Task 4: Verification

- [ ] Run `npx playwright test --reporter=list` (all specs) and `npx tsc -b --force`.
- [ ] Confirm `dark-mode.spec.ts` still reports 0 contrast findings.
- [ ] Commit and push to `origin master`; rebuild the desktop installer at the end of all phases.

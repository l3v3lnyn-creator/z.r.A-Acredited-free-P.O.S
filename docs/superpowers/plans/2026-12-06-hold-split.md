# Hold, Recall and Split Tender (Phase 3)

**Goal:** A cashier can park a cart and serve the next customer, then bring it back; and one sale can be paid with more than one method (cash + card).

**Architecture:**
- **Hold/recall** is device-local. A new Dexie table `held_carts` (schema v11) stores a snapshot of the cart with a label. No server, no outbox — a held cart belongs to the till it was parked on, and must work with no network.
- **Split tender** extends `CreateSaleInput` with `payments: SalePayment[]`. The invoice carries the breakdown in a new `payments` jsonb column (local field + outbox payload + server migration). The ZRA fiscal payload keeps a single `payment_type_code`, taken from the largest payment.

**Tech Stack:** React 18, TypeScript, Dexie, Tailwind, Playwright, Supabase migration.

## Global Constraints

- Hold/recall works offline and survives an app reload.
- Recalling over a non-empty cart asks before discarding it.
- Split payments must sum to at least the sale total; the confirm button stays disabled until they do.
- Single-method checkout behaviour is unchanged.
- `npx tsc -b --force` exit 0; dark mode contrast clean.

## Review Focus

1. Hold must clear the active cart only after the Dexie write succeeds.
2. Recall must remove the held row so it cannot be recalled twice.
3. Split amounts must be to 2 dp and never exceed the total by accident (change is cash only).
4. A split sale must still record stock movements and sync exactly once.
5. Server migration must be additive and idempotent.

---

### Task 1: Hold and recall

**Files:** `src/lib/db.ts`, `src/lib/repo/heldCarts.ts`, `src/hooks/useHeldCarts.ts`, `src/views/RegisterView.tsx`, `e2e/hold-recall.spec.ts`

- [x] Failing test: add a product, hold the sale, cart empties, open Held sales, recall, quantity returns.
- [x] Add Dexie v11 `held_carts` table.
- [x] Repo + hook.
- [x] Register toolbar `Held sales` button, cart `Hold sale` button, recall modal.
- [x] Test green, `tsc`, commit.

### Task 2: Split tender

**Files:** `src/lib/repo/invoices.ts`, `src/lib/types.ts` (if needed), `src/views/RegisterView.tsx`, `supabase/migrations/20261206120000_invoice_payments.sql`, `e2e/split-tender.spec.ts`

- [x] Failing test: sell a 10.00 product, split cash 4.00 + card 6.00, complete, receipt appears and the invoice is stored with both payments.
- [x] Add `payments` to the sale input, invoice and outbox payload.
- [x] Checkout modal: "Split payment" toggle, method/amount rows, remaining figure, disabled confirm until covered.
- [x] Server migration adds `payments jsonb not null default '[]'` and persists it during sync.
- [x] Test green, `tsc`, apply migration, commit.

### Task 3: Verification

- [ ] Full suite green, dark mode 0 findings, push, rebuild the desktop installer.

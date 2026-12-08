# Sale Discount + Printed Credit Slip — Design

**Date:** 2026-12-08
**Status:** Implemented (user said "yes" to both)

## Intent
Two gaps at the register after the per-line discount and credit-sale work:

1. A cashier can discount individual lines, but there is no quick way to take a
   percentage off the **whole sale** (e.g. "10% off everything today").
2. A customer who takes goods on account gets a digital balance but no paper
   **credit slip** to sign and take away.

## Goals
- Add a whole-sale percentage discount that combines with per-line discounts.
- Keep VAT, the cart total, the stored invoice lines and the receipt in agreement.
- Print a credit slip (58 mm / 80 mm) showing items, total, paid to date and the
  balance due, with customer/cashier signature lines.
- Reuse the existing printer pipeline (Bluetooth ESC/POS, USB/network raw,
  browser/desktop HTML fallback) and work offline.
- No schema changes or migrations.

## Non-goals
- A whole-sale *fixed amount* discount (percentage only).
- Discount codes/coupons or manager approval workflows.
- Automatic printing of the credit slip (Bluetooth needs a user gesture, so it is
  a button on the receipt screen and in Sales).
- Changing how part payments are recorded.

## Sale discount — approach
`src/lib/cart.ts` gains an optional `saleDiscountPercent` argument on
`cartUnitPrice`, `cartDiscountPercent` and `computeTotals`. The sale percentage
stacks **multiplicatively** on top of the line discount and any manual price:

```
unit = (manual price ?? list) × (1 − line %) × (1 − sale %)
```

Composing on the price keeps VAT correct per line and needs no invoice schema
change: the stored `unitPrice` is already the effective price, and
`discountPercent` records the combined reduction for reporting.

`RegisterView` keeps the percentage in state, persists it with the cart in
`sessionStorage`, and clears it when the cart is cleared. A "Add sale discount"
control in the totals panel opens a small dialog (percent + 5/10/15/20/25 chips)
gated by the existing `register.discount` privilege. The totals panel already
shows a single "Discount" savings line, so the sale discount appears there
together with any line discounts.

## Credit slip — approach
`src/lib/printer.ts` gains `CreditSlipData`, `buildCreditSlipEscPos`,
`buildCreditSlipHTML` and `printCreditSlip`, modelled on the Z-report builders.

Triggers:
- **Receipt screen** (`ReceiptModal`) — when `balanceDue > 0`, the preview shows
  "Balance due" and a **Print credit slip** button.
- **Sales → sale detail** (`SalesView`) — the same button when a balance remains
  (reprint or hand over later).

`paid` is derived as `total − balanceDue`, which is the deposit at sale time and
the total settled so far on a later reprint.

## Layout
```
          CREDIT SLIP
           ON ACCOUNT
--------------------------------
<brand / store / location>
Slip #: <receipt or local no>
Date: <timestamp>
Customer: <name>
--------------------------------
ITEMS
  2 x Bread            ZMW 20.00
  1 x Milk             ZMW 15.00
--------------------------------
Total                  ZMW 35.00
Paid to date           ZMW 10.00
BALANCE DUE            ZMW 25.00
--------------------------------
Customer signature: __________
Cashier: ______________
```

## Verification
- Unit: `tests/unit/cart.test.ts` — stacking, clamping, VAT, savings.
- E2E: `e2e/discount.spec.ts` (whole-sale discount, remove/apply, stored line),
  `e2e/credit-slip.spec.ts` (deposit 40, balance 60, printed slip contents).
- `npx tsc -b --force`, `npx vitest run`, full Playwright suite.

# Printed Z-Report — Design

**Date:** 2026-12-08
**Status:** Approved (user said "proceed")

## Intent
At shift close, a manager needs a printed Z-report (end-of-shift cash-up slip) for the
drawer, the cash box, and the accountant. Today the Shift Report screen computes every
number and exports CSV/Excel, but there is no thermal printout.

## Goals
- Print a thermal Z-report (58 mm and 80 mm) from the Shift Report screen.
- Reuse the existing printer pipeline: Bluetooth/wireless ESC/POS, USB/network raw, and
  browser/desktop HTML fallback.
- Work offline and in the packaged desktop app.
- No new tables or migrations — use the values the screen already computes.

## Non-goals
- Storing a snapshot of the Z-report in the database.
- Reprinting arbitrary historical closures with full sales detail (closure rows only store
  cash fields; sales totals/refunds/VAT/items are not persisted on them).
- Changing the shift-closure schema or its sync payload.

## Approach
Add `ZReportData`, `buildZReportEscPos`, `buildZReportHTML`, and `printZReport` to
`src/lib/printer.ts`, modelled on the existing receipt/test-receipt builders. Add a
"Print Z-report" button to `ShiftReport` in `ManagementView.tsx` that assembles the data
from the values already in scope, loads printer settings with `loadPrinterSettings()`,
and prints. Result is surfaced through the existing toasts.

## Layout
```
            Z REPORT
        END OF SHIFT
--------------------------------
<brand / store>
<location>
Shift: <date>       Cashier: <name>
Opened: <time>      Closed: <time>
--------------------------------
SALES
  Transactions            n
  Items sold              n
  Gross sales      ZMW x.xx
  Refunds          ZMW x.xx
  VAT collected    ZMW x.xx
--------------------------------
CASH DRAWER
  Opening float    ZMW x.xx
  Cash sales       ZMW x.xx
  Pay in           ZMW x.xx
  Pay out          ZMW x.xx
  Expenses         ZMW x.xx
  Expected cash    ZMW x.xx
  Counted cash     ZMW x.xx
  Variance         ZMW x.xx  (OVER/SHORT)
--------------------------------
Cashier: ________  Manager: ________
Printed: <timestamp>
```

## Decisions (mine)
- Print the **current shift** only. Historical closures keep the existing list; adding a
  schema field for a full reprint is a separate change.
- Variance is shown as `counted - expected` with an OVER/SHORT/BALANCED label, matching
  `shiftCashTotals`.
- Reuse `loadPrinterSettings()` at print time so a settings change is picked up without
  a reload.
- Empty cashier selection prints "All cashiers".

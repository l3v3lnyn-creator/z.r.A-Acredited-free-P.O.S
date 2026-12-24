import { test, expect, type Page } from "@playwright/test";
import {
  deleteCashByDescriptionPrefix,
  deleteInvoicesByLocalidPrefix,
  deleteShiftClosures,
  findShiftClosures,
  insertCashTransaction,
  insertInvoice,
} from "./support/backend";

/**
 * Shift reconciliation.
 *
 * The cashier counts the drawer at the end of a shift. Expected cash is the
 * opening float plus cash sales (refunds reduce it), pay-ins, minus pay-outs
 * and expenses. The difference is the over/short, and closing the shift keeps
 * a record that works offline and uploads later.
 *
 * The tests own their dates and rows so sales from the rest of the suite cannot
 * move the expected figure.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

const DAY_A = "2031-05-05";
const DAY_B = "2031-05-06";
const DAY_C = "2031-05-07";
const DAY_D = "2031-05-08";

async function signIn(page: Page, navLabel: string): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(`button[aria-label="${navLabel}"]`)).toBeVisible({ timeout: 45_000 });
  await page.locator(`button[aria-label="${navLabel}"]`).click();
}

async function openShiftReport(page: Page, day: string): Promise<void> {
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(day);
}

const ALL_DAYS = [DAY_A, DAY_B, DAY_C, DAY_D];

async function resetShiftData(): Promise<void> {
  await deleteInvoicesByLocalidPrefix("e2e-shift-");
  await deleteCashByDescriptionPrefix("e2e-shift-");
  await deleteShiftClosures(ALL_DAYS);
}

test.beforeAll(async () => {
  await resetShiftData();
});

test.afterAll(async () => {
  await resetShiftData();
});

test.describe("shift reconciliation", () => {
  test("expected cash follows float, cash sales, refunds and pay-outs", async ({ page }) => {
    await insertInvoice({
      localid: "e2e-shift-cash",
      user_name: "E2E Run",
      lines: [],
      tot_amt: 10,
      payments: [{ method: "cash", amount: 10 }],
      refund: false,
      created_at: `${DAY_A}T09:00:00Z`,
    });
    await insertInvoice({
      localid: "e2e-shift-card",
      user_name: "E2E Run",
      lines: [],
      tot_amt: 10,
      payments: [{ method: "card", amount: 10 }],
      refund: false,
      created_at: `${DAY_A}T09:05:00Z`,
    });
    await insertInvoice({
      localid: "e2e-shift-refund",
      user_name: "E2E Run",
      lines: [],
      tot_amt: 5,
      payments: [{ method: "cash", amount: 5 }],
      refund: true,
      created_at: `${DAY_A}T09:10:00Z`,
    });
    await insertCashTransaction({
      type: "pay_out",
      amount: 3,
      category: "float",
      description: "e2e-shift-payout",
      created_at: `${DAY_A}T09:15:00Z`,
    });

    await signIn(page, "Management");
    await openShiftReport(page, DAY_A);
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

  test("closing a shift records the variance and survives a reload", async ({ page }) => {
    await insertInvoice({
      localid: "e2e-shift-day-b",
      user_name: "E2E Run",
      lines: [],
      tot_amt: 10,
      payments: [{ method: "cash", amount: 10 }],
      refund: false,
      created_at: `${DAY_B}T09:00:00Z`,
    });

    await signIn(page, "Management");
    await openShiftReport(page, DAY_B);
    await page.getByLabel("Opening float").fill("100.00");
    await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 110.00");
    await page.getByLabel("Counted cash").fill("107.00");
    await page.getByRole("button", { name: "Close shift", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/shift closed/i)).toBeVisible();

    const history = page.getByRole("list", { name: "Closed shifts" });
    await expect(history.getByText("ZMW 107.00")).toBeVisible();
    await expect(history.getByText("ZMW -3.00")).toBeVisible();

    await page.reload();
    await page.locator('button[aria-label="Management"]').click();
    await openShiftReport(page, DAY_B);
    await expect(page.getByRole("list", { name: "Closed shifts" }).getByText("ZMW -3.00")).toBeVisible();
  });

  test("close needs a counted amount and closing twice keeps both records", async ({ page }) => {
    await signIn(page, "Management");
    await openShiftReport(page, DAY_C);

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

  test("a shift closed offline uploads when the network returns", async ({ page }) => {
    await insertInvoice({
      localid: "e2e-shift-day-d",
      user_name: "E2E Run",
      lines: [],
      tot_amt: 10,
      payments: [{ method: "cash", amount: 10 }],
      refund: false,
      created_at: `${DAY_D}T09:00:00Z`,
    });

    await signIn(page, "Management");
    await openShiftReport(page, DAY_D);

    await page.route("**/rest/v1/**", (r) => r.abort());
    await page.route("**/auth/v1/**", (r) => r.abort());
    await page.getByLabel("Opening float").fill("100.00");
    await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 110.00");
    await page.getByLabel("Counted cash").fill("105.00");
    await page.getByRole("button", { name: "Close shift", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
    await expect(page.getByRole("list", { name: "Closed shifts" }).getByText("ZMW -5.00")).toBeVisible();

    await page.unroute("**/rest/v1/**");
    await page.unroute("**/auth/v1/**");
    await expect
      .poll(
        async () => {
          const rows = await findShiftClosures<{ variance: string | number }>(DAY_D, "variance");
          return rows.filter((row) => Number(row.variance) === -5).length;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBeGreaterThan(0);
  });
});

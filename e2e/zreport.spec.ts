import { test, expect, type Page } from "@playwright/test";
import {
  deleteCashByDescriptionPrefix,
  deleteInvoicesByLocalidPrefix,
  insertCashTransaction,
  insertInvoice,
} from "./support/backend";

/**
 * Printed Z-report.
 *
 * At shift close the manager prints an end-of-shift slip. The report is built
 * from the same local numbers the Shift Report screen shows, so it works
 * offline. This test replaces the desktop print bridge with a fake that
 * captures the HTML, then checks the slip carries the shift's figures.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";
const DAY = "2031-06-01";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label="Management"]')).toBeVisible({ timeout: 45_000 });
  await page.locator('button[aria-label="Management"]').click();
}

test.beforeAll(async () => {
  await deleteInvoicesByLocalidPrefix("e2e-zreport-");
  await deleteCashByDescriptionPrefix("e2e-zreport-");
  await insertInvoice({
    localid: "e2e-zreport-cash",
    user_name: "E2E Run",
    lines: [],
    tot_amt: 10,
    payments: [{ method: "cash", amount: 10 }],
    refund: false,
    created_at: `${DAY}T09:00:00Z`,
  });
  await insertInvoice({
    localid: "e2e-zreport-card",
    user_name: "E2E Run",
    lines: [],
    tot_amt: 10,
    payments: [{ method: "card", amount: 10 }],
    refund: false,
    created_at: `${DAY}T09:05:00Z`,
  });
  await insertInvoice({
    localid: "e2e-zreport-refund",
    user_name: "E2E Run",
    lines: [],
    tot_amt: 5,
    payments: [{ method: "cash", amount: 5 }],
    refund: true,
    created_at: `${DAY}T09:10:00Z`,
  });
  await insertCashTransaction({
    type: "pay_out",
    amount: 3,
    category: "float",
    description: "e2e-zreport-payout",
    created_at: `${DAY}T09:15:00Z`,
  });
});

test.afterAll(async () => {
  await deleteInvoicesByLocalidPrefix("e2e-zreport-");
  await deleteCashByDescriptionPrefix("e2e-zreport-");
});

test.describe("printed Z-report", () => {
  test("prints an end-of-shift slip with the shift numbers", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Shift Report", exact: true }).click();
    await page.locator('input[type="date"]').fill(DAY);
    await page.getByLabel("Opening float").fill("100.00");
    await page.getByLabel("Counted cash").fill("102.00");

    // Wait for the background sync to pull the seeded invoices into the shift
    // before printing, otherwise the slip can be generated with zero sales.
    await expect(page.getByText("Shift sales").locator("..")).toContainText("ZMW 20.00", { timeout: 30_000 });

    // Replace the desktop print bridge so the slip HTML is captured instead of
    // opening a printer dialog. The button reads window.pos at click time.
    await page.evaluate(() => {
      (window as unknown as { __zhtml: string | null }).__zhtml = null;
      (window as unknown as { pos: unknown }).pos = {
        isDesktop: true,
        platform: "win32",
        printHtml: async (html: string) => {
          (window as unknown as { __zhtml: string | null }).__zhtml = html;
          return { ok: true };
        },
      };
    });

    await page.getByRole("button", { name: "Print Z-report", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/Z-report sent to printer/i)).toBeVisible({ timeout: 20_000 });

    const html = await page.evaluate(() => (window as unknown as { __zhtml: string | null }).__zhtml ?? "");
    expect(html).toContain("Z REPORT");
    expect(html).toContain(DAY);
    // Gross sales exclude the refund: 10 + 10 = 20.
    expect(html).toContain("Gross sales");
    expect(html).toContain("ZMW 20.00");
    // Cash in the drawer: 10 cash sale - 5 cash refund = 5.
    expect(html).toContain("Cash sales");
    expect(html).toContain("ZMW 5.00");
    // 100 float + 5 cash - 3 pay out = 102 expected, counted 102, balanced.
    expect(html).toContain("Expected cash");
    expect(html).toContain("ZMW 102.00");
    expect(html).toContain("BALANCED");
  });
});

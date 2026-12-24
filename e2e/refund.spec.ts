import { test, expect, type Page } from "@playwright/test";
import {
  deleteInvoicesByLine,
  deleteProductsByPlu,
  findInvoicesByLine,
  findProductByPlu,
} from "./support/backend";

/**
 * Refunds / returns.
 *
 * A completed sale must be returnable without deleting the original receipt.
 * The return creates a credit note linked to the sale, puts the stock back and
 * leaves the original sale visible in history.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

async function signIn(page: Page, navLabel: string): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(`button[aria-label="${navLabel}"]`)).toBeVisible({ timeout: 45_000 });
  await page.locator(`button[aria-label="${navLabel}"]`).click();
}

test.describe("refunds and returns", () => {
  const plu = `E2E-RF-${Date.now()}`;
  const name = `E2E Refund Product ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await deleteInvoicesByLine(name);
    await deleteProductsByPlu([plu]);
  });

  test("refunds one line and restores stock", async ({ page }) => {
    await signIn(page, "Products");
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("10.00");
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i).first()).toBeVisible({ timeout: 20_000 });

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await page.keyboard.press("Enter");
    await expect(page.locator("main aside li")).toHaveCount(1);

    // Sell two, paid in cash.
    await page.locator("main aside li").first().getByLabel(`Increase ${name}`).click();
    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
    await page.keyboard.press("F4");
    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(sold).toBeHidden();

    // Open the sale and return one unit.
    await page.locator('button[aria-label="Sales"]').click();
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });
    await page.locator("table tbody tr").first().click();
    await expect(page.getByRole("dialog").filter({ hasText: "Receipt" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("dialog").getByText(name, { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "Refund", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Refund sale" })).toBeVisible();
    await page.getByLabel(`Refund quantity for ${name}`).fill("1");
    await page.getByLabel("Refund reason").fill("E2E customer return");
    await page.getByRole("button", { name: "Issue refund", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/refund/i).first()).toBeVisible({ timeout: 30_000 });

    // The credit note is a refund row linked to the original sale.
    await expect
      .poll(
        async () => {
          const rows = await findInvoicesByLine<{
            refund: boolean;
            original_invoice_id: string | null;
            tot_amt: string;
          }>(name, "refund,original_invoice_id,tot_amt", { refund: "eq.true" });
          return rows[0]?.original_invoice_id ? Number(rows[0].tot_amt) : 0;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(10);

    // Two sold, one returned: stock is back to four.
    await expect
      .poll(
        async () => {
          const rows = await findProductByPlu<{ stock_quantity: string }>(plu, "stock_quantity");
          return rows[0]?.stock_quantity !== undefined ? Number(rows[0].stock_quantity) : -1;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(4);
  });
});

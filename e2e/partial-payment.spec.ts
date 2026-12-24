import { test, expect, type Page } from "@playwright/test";
import {
  deleteCustomerByName,
  deleteInvoicesByLine,
  deleteProductsByPlu,
  findInvoicesByLine,
  sumSalePaymentsForLine,
} from "./support/backend";

/**
 * Credit sales and part payments.
 *
 * A sale can go on a customer's account, then be settled in pieces. Each
 * payment must lower the balance without closing the sale, and the last one
 * must clear it.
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

test.describe("credit sales and part payments", () => {
  const plu = `E2E-PP-${Date.now()}`;
  const name = `E2E Part Pay Product ${plu.slice(-5)}`;
  const customer = `E2E Part Pay Customer ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await deleteInvoicesByLine(name);
    await deleteProductsByPlu([plu]);
    await deleteCustomerByName(customer);
  });

  test("takes a deposit, then settles the balance in two payments", async ({ page }) => {
    await signIn(page, "Products");
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("100.00");
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i).first()).toBeVisible({ timeout: 20_000 });

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await page.keyboard.press("Enter");
    await expect(page.locator("main aside li")).toHaveCount(1);

    await page.keyboard.press("F2");
    const checkout = page.getByRole("dialog").filter({ hasText: "Complete sale" });
    await expect(checkout).toBeVisible();

    await checkout.getByRole("button", { name: "Credit", exact: true }).click();
    await checkout.getByLabel("New customer name").fill(customer);
    await checkout.getByRole("button", { name: "Add", exact: true }).click();
    await expect(checkout.getByLabel("Customer account")).not.toHaveValue("", { timeout: 20_000 });

    await checkout.getByRole("button", { name: "Confirm & fiscalise", exact: true }).click();
    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(sold).toBeHidden();

    // Pay 40 of the 100 owed.
    await page.locator('button[aria-label="Sales"]').click();
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });
    await page.locator("table tbody tr").first().click();
    const receipt = page.getByRole("dialog").filter({ hasText: "Receipt" });
    await expect(receipt).toBeVisible({ timeout: 20_000 });
    await receipt.getByRole("button", { name: "Record payment", exact: true }).click();
    const pay = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Record payment" }) });
    await expect(pay.getByLabel("Amount received")).toBeVisible();
    await pay.getByLabel("Amount received").fill("40.00");
    await pay.getByRole("button", { name: "Record payment", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/still due/i).first()).toBeVisible({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const rows = await findInvoicesByLine<{ balance_due: string; payment_status: string }>(
            name,
            "balance_due,payment_status",
          );
          return rows[0] ? { due: Number(rows[0].balance_due), status: rows[0].payment_status } : null;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toEqual({ due: 60, status: "credit" });

    // Settle the remaining 60.
    await page.locator("table tbody tr").first().click();
    const receipt2 = page.getByRole("dialog").filter({ hasText: "Receipt" });
    await expect(receipt2).toBeVisible({ timeout: 20_000 });
    await receipt2.getByRole("button", { name: "Record payment", exact: true }).click();
    const pay2 = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Record payment" }) });
    await expect(pay2.getByLabel("Amount received")).toBeVisible();
    await pay2.getByLabel("Amount received").fill("60.00");
    await pay2.getByRole("button", { name: "Record payment", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/settled in full/i).first()).toBeVisible({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const rows = await findInvoicesByLine<{ balance_due: string; payment_status: string }>(
            name,
            "balance_due,payment_status",
          );
          return rows[0] ? { due: Number(rows[0].balance_due), status: rows[0].payment_status } : null;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toEqual({ due: 0, status: "paid" });

    expect(await sumSalePaymentsForLine(name)).toBe(100);
  });
});

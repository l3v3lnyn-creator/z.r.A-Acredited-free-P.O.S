import { test, expect, type Page } from "@playwright/test";
import { deleteInvoicesByLine, deleteProductsByPlu, findInvoicesByLine } from "./support/backend";

/**
 * Split tender.
 *
 * One sale, more than one way to pay: part cash, part card. The checkout must
 * show what is still due, refuse to complete until it is covered, and store the
 * breakdown on the invoice so reports and the server can see it.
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

test.describe("split tender", () => {
  const plu = `E2E-SP-${Date.now()}`;
  const name = `E2E Split Product ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await deleteInvoicesByLine(name);
    await deleteProductsByPlu([plu]);
  });

  test("pay part cash and part card", async ({ page }) => {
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

    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();

    await page.getByRole("button", { name: "Split payment", exact: true }).click();
    await page.getByLabel("Cash amount").fill("4.00");
    await page.getByLabel("Card amount").fill("6.00");
    await expect(page.getByText(/Remaining:/)).toContainText("ZMW 0.00");

    await page.keyboard.press("F4");
    const dialog = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText("Split payment", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Cash", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Card", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // The breakdown reaches the server with the sale.
    await expect
      .poll(
        async () => {
          const rows = await findInvoicesByLine<{ payments: Array<{ method: string; amount: number }> }>(
            name,
            "payments",
          );
          return rows[0]?.payments?.length ?? 0;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(2);
  });
});

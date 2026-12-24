import { test, expect, type Page } from "@playwright/test";
import { deleteInvoicesByLine, deleteProductsByPlu } from "./support/backend";

/**
 * Register speed.
 *
 * Cashiers on a busy till do not want to search for the same item twice.
 * Quick keys surface the top sellers as one-tap buttons; keyboard shortcuts
 * cover payment, removing a line and a help sheet; cash notes make the
 * checkout tender fast. These tests drive the real register offline-capable
 * cache, not mocks.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

async function signIn(page: Page, navLabel = "Register"): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(`button[aria-label="${navLabel}"]`)).toBeVisible({ timeout: 45_000 });
  await page.locator(`button[aria-label="${navLabel}"]`).click();
  if (navLabel === "Register") {
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
  }
}

test.describe("register speed", () => {
  const plu = `E2E-RS-${Date.now()}`;
  const name = `E2E Speed Product ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await deleteInvoicesByLine(name);
    await deleteProductsByPlu([plu]);
  });
  test("shortcuts open payment, remove a line and show help", async ({ page }) => {
    await signIn(page);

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

  test("cash notes fill the tender and F4 completes the sale", async ({ page }) => {
    await signIn(page, "Products");
    await page.getByRole("button", { name: "+ New", exact: true }).click();

    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("9.99");
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i)).toBeVisible({ timeout: 20_000 });

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });

    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await page.keyboard.press("Enter");
    await expect(page.locator("main aside li")).toHaveCount(1);

    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();

    await page.getByRole("button", { name: "ZMW 20.00", exact: true }).click();
    await expect(page.getByLabel("Amount tendered")).toHaveValue("20.00");
    await expect(page.getByText(/Change due:/)).toContainText("ZMW 10.01");

    await page.keyboard.press("F4");
    const dialog = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

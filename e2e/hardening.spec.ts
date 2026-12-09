import { test, expect, type Page } from "@playwright/test";

/**
 * Round-2 production hardening: backup reminder, idle lock, supplier directory,
 * stock take and the activity log. These screens are local-first, so the test
 * needs no management token and no network after sign-in.
 */

const EMAIL = process.env.E2E_EMAIL ?? "llmulengachola@gmail.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "Lusaka2026!";

async function signIn(page: Page, navLabel: string): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: navLabel, exact: true })).toBeVisible({ timeout: 45_000 });
}

test.describe("production hardening", () => {
  test.setTimeout(90_000);

  test("reminds a till that has never been backed up", async ({ page }) => {
    await signIn(page, "Register");
    await expect(page.getByText(/never been backed up/i)).toBeVisible({ timeout: 10_000 });
  });

  test("locks after inactivity and unlocks with the password", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("idle_lock_minutes", "1"));
    await page.clock.install();
    await signIn(page, "Register");

    await page.clock.fastForward(65_000);

    await expect(page.getByRole("heading", { name: "Till locked" })).toBeVisible({ timeout: 10_000 });
    await page.locator("#lock-password").fill(PASSWORD);
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Till locked" })).toHaveCount(0, { timeout: 45_000 });
  });

  test("adds a supplier, posts a stock take and records both in the activity log", async ({ page }) => {
    await signIn(page, "Inventory");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();

    const supplierName = `E2E Supplier ${Date.now().toString().slice(-6)}`;

    await page.getByRole("button", { name: "Suppliers", exact: true }).click();
    await page.getByRole("button", { name: "Add supplier", exact: true }).first().click();
    const supplierDialog = page.getByRole("dialog");
    await supplierDialog.locator("input").nth(0).fill(supplierName);
    await supplierDialog.locator("input").nth(1).fill("0977000000");
    await supplierDialog.getByRole("button", { name: "Add supplier", exact: true }).click();
    await expect(page.getByText(supplierName, { exact: true })).toBeVisible({ timeout: 20_000 });

    await page.getByRole("button", { name: "Stock Take", exact: true }).click();
    await page.getByRole("button", { name: "New stock take", exact: true }).first().click();
    await expect(page.getByText(/^ST-\d{8}-/).first()).toBeVisible({ timeout: 20_000 });

    const countInput = page.locator('table input[type="number"]').first();
    await expect(countInput).toBeVisible({ timeout: 20_000 });
    await countInput.fill("5");
    await page.getByRole("button", { name: "Save counts", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/counts saved/i)).toBeVisible({ timeout: 20_000 });

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Post variance", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/stock take posted/i)).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: "Management", exact: true }).click();
    await page.getByRole("button", { name: "Activity Log", exact: true }).click();
    await expect(page.locator("table tbody").getByText("Supplier added", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("table tbody").getByText("Stock take", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  });
});

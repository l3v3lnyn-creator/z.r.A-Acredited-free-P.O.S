import { test, expect, type Page } from "@playwright/test";

/**
 * Held sales.
 *
 * A customer forgets something and steps out, or a second customer reaches the
 * till first. The cashier parks the cart and recalls it later. Holds live in
 * Dexie, so they survive a reload and work with no network.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label="Register"]')).toBeVisible({ timeout: 45_000 });
  await page.locator('button[aria-label="Register"]').click();
  await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
}

test.describe("held sales", () => {
  test("park a cart and bring it back", async ({ page }) => {
    await signIn(page);

    await page.locator("main button.card").first().click();
    await expect(page.locator("main aside li")).toHaveCount(1);

    await page.getByRole("button", { name: "Hold sale", exact: true }).click();
    await expect(page.locator("main aside li")).toHaveCount(0);
    await expect(page.getByText("Cart is empty", { exact: true })).toBeVisible();

    // The hold lives in Dexie, so it survives a reload of the till.
    await page.reload();
    await expect(page.locator('button[aria-label="Register"]')).toBeVisible({ timeout: 45_000 });
    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });

    await page.getByRole("button", { name: /^Held sales/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Held sales", exact: true })).toBeVisible();
    await expect(dialog.getByText("1 item", { exact: true })).toBeVisible();

    await dialog.getByRole("button", { name: "Recall", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("main aside li")).toHaveCount(1);
    await expect(page.locator("main aside input[aria-label^='Quantity for']")).toHaveValue("1");

    // The recalled hold is gone from the list.
    await page.getByRole("button", { name: /^Held sales/ }).click();
    await expect(page.getByRole("dialog").getByText("No held sales", { exact: true })).toBeVisible();
  });
});

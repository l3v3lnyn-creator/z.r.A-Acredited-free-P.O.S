import { test, expect, type Page } from "@playwright/test";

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

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label="Register"]')).toBeVisible({ timeout: 45_000 });
  await page.locator('button[aria-label="Register"]').click();
  await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
}

test.describe("register speed", () => {
  test("quick keys add a top product with one tap", async ({ page }) => {
    await signIn(page);

    const region = page.getByRole("region", { name: "Quick keys" });
    await expect(region).toBeVisible();

    const first = region.getByRole("button").first();
    const label = await first.getAttribute("aria-label");
    expect(label).toMatch(/^Quick add /);

    const name = label!.replace("Quick add ", "");
    await first.click();
    await expect(page.getByLabel(`Quantity for ${name}`, { exact: true })).toHaveValue("1");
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
});

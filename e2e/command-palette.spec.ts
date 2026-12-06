import { test, expect, type Page } from "@playwright/test";

/**
 * Command palette.
 *
 * A cashier can jump to any screen the role is allowed to open with Ctrl+K
 * (Cmd+K), type a few letters and press Enter, without hunting through the
 * header. The palette also offers appearance and account actions.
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
}

test.describe("command palette", () => {
  test("Ctrl+K opens the palette and Enter runs the highlighted command", async ({ page }) => {
    await signIn(page, "Register");

    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();

    const search = page.getByLabel("Search commands");
    await search.fill("PRODUCTS"); // filtering is case-insensitive
    await expect(dialog.getByRole("option", { name: /Go to Products/i })).toBeVisible();

    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(page.locator('button[aria-label="Products"]')).toHaveAttribute("data-active", "true");
  });

  test("the palette filters, moves with arrows and closes on Escape", async ({ page }) => {
    await signIn(page, "Register");
    await page.getByRole("button", { name: "Command palette" }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();

    const search = page.getByLabel("Search commands");
    await search.fill("zzzz");
    await expect(dialog.getByText("No matching commands")).toBeVisible();
    await expect(dialog.getByRole("option")).toHaveCount(0);

    await search.fill("go to");
    await expect(dialog.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(dialog.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("Ctrl+K closes an open palette instead of stacking one", async ({ page }) => {
    await signIn(page, "Register");
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
  });
});

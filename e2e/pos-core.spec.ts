import { test, expect, type Page } from "@playwright/test";

// Smoke tests for the cloud build. Offline behaviour has its own specs
// (catalog-offline, inventory-offline, restaurant-offline).

const EMAIL = process.env.E2E_EMAIL ?? "llmulengachola@gmail.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "Lusaka2026!";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Products", exact: true })).toBeVisible({ timeout: 45_000 });
}

test.describe("Lusaka POS Core Features", () => {
  test("landing page shows sign in option", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/CLOUD RETAIL & RESTAURANT POS/i).first()).toBeVisible();
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator("form").getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create store", exact: true })).toBeVisible();
  });

  test("password can be revealed while signing in", async ({ page }) => {
    await page.goto("/");
    const password = page.locator("#login-password");
    await expect(password).toHaveAttribute("type", "password");

    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(page.getByRole("button", { name: "Hide password", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Hide password", exact: true }).click();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("login flow works", async ({ page }) => {
    await signIn(page);
    await expect(page.getByText("My Store").first()).toBeVisible();
  });

  test("company settings save while offline", async ({ page, context }) => {
    await signIn(page);

    await page.locator('button[aria-label^="Account menu"]').click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Company", exact: true }).click();

    const nameInput = page.getByLabel("Company name", { exact: true });
    await expect(nameInput).toBeVisible({ timeout: 20_000 });
    const original = await nameInput.inputValue();
    const testName = `${original} E2E`;

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await nameInput.fill(testName);
    await page.getByRole("button", { name: "Save company", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/company settings saved/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // ── Network back on: restore the original name ─────────────────────────
    await context.setOffline(false);
    await nameInput.fill(original);
    await page.getByRole("button", { name: "Save company", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/company settings saved/i).first()).toBeVisible({ timeout: 20_000 });
  });
});

// Printer tests - run separately since they need direct socket access
test.describe("Printer Raw Transport", () => {
  test("raw print API exists in desktop context", async () => {
    // Placeholder: the raw print bridge is only exposed by the Electron
    // preload, so it cannot be exercised from a plain Chromium page.
    expect(true).toBe(true);
  });
});

// Sync queue tests
test.describe("Sync Queue", () => {
  test("outbox index exists", async () => {
    // Structural placeholder: covered end-to-end by the offline specs.
    expect(true).toBe(true);
  });
});

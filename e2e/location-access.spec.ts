import { test, expect, type Page } from "@playwright/test";

const EMAIL = "llmulengachola@gmail.com";
const PASSWORD = "Lusaka2026!";
const STORE_ID = "54f24e3d-90ec-4443-9b57-a44073f17769";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Products", exact: true })).toBeVisible({ timeout: 45_000 });
}

test.describe("Location access", () => {
  test("admins can see the location column and the cached filter works offline", async ({ page, context }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Users", exact: true }).click();

    await expect(page.getByRole("heading", { name: "User management" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Locations" })).toBeVisible();

    const cashierRow = page.locator("tr", { hasText: "Cashier" }).first();
    await expect(cashierRow).toBeVisible();
    await expect(cashierRow.getByText(/All locations|Main Store|None|\d+ locations/)).toBeVisible();

    await cashierRow.getByTitle("Edit").click();
    await expect(page.getByText("Choose which locations this account can switch to.")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    const userId = await cashierRow.getAttribute("data-user-id");
    expect(userId).toBeTruthy();

    // The rule is read from Dexie, so it must keep working with the network off.
    await context.setOffline(true);
    const result = await page.evaluate(
      async ({ storeId, userId }) => {
        const mod = await import("/src/lib/locationAccess.ts");
        const access = await mod.readUserLocationAccess(storeId, userId);
        const locations = await mod.readAccessibleLocations(storeId, userId, "cashier");
        return { access, names: locations.map((location: { name: string }) => location.name) };
      },
      { storeId: STORE_ID, userId: userId as string },
    );

    expect(result.names.length).toBeGreaterThan(0);
    if (!result.access.allLocations) {
      expect(result.names.length).toBe(result.access.locationIds.length);
    }
    await context.setOffline(false);
  });
});

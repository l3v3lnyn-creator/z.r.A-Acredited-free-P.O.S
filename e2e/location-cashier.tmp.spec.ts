import { test, expect, type Page } from "@playwright/test";

const EMAIL = "e2e.location@lusaka.test";
const PASSWORD = "Lusaka2026!";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sales", exact: true })).toBeVisible({ timeout: 45_000 });
}

async function expectRestrictedSwitcher(page: Page): Promise<void> {
  const switcher = page.getByRole("button", { name: /Main Store|All locations|No locations/ }).first();
  await expect(switcher).toBeVisible();
  await expect(switcher).toContainText("Main Store");
  await switcher.click();
  await expect(page.getByRole("button", { name: "All locations", exact: true })).toHaveCount(0);
  await expect(page.getByText("Back room", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Main Store", exact: true })).toBeVisible();
}

test.describe("Cashier location restriction", () => {
  test("cashier only sees the assigned location, online and offline", async ({ page, context }) => {
    await signIn(page);
    await expectRestrictedSwitcher(page);

    // Wait for the offline cache to contain the assignment, then reload with
    // the network off and check the same restriction comes from Dexie.
    await page.waitForFunction(async () => {
      const mod = await import("/src/lib/locationAccess.ts");
      const access = await mod.readUserLocationAccess(
        "54f24e3d-90ec-4443-9b57-a44073f17769",
        "5f8af021-c201-4e9a-96a6-20541d370529",
      );
      return access.allLocations === false && access.locationIds.length === 1;
    });

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("button", { name: "Sales", exact: true })).toBeVisible({ timeout: 45_000 });
    await expectRestrictedSwitcher(page);
    await context.setOffline(false);
  });
});

import { test, expect, type Page } from "@playwright/test";
import {
  deleteManagedUser,
  deleteRolePermissions,
  ensureStoreUser,
  findRolePermission,
  setRolePermission,
} from "./support/backend";

/**
 * WnO-style role permissions.
 *
 * The role editor used to be a static map compiled into the app, so a store
 * could not change what a cashier or viewer may do. It now stores one bitmask
 * per (store, role, function) in Dexie and queues a `role_permission` op, so an
 * admin can change access on a till with no network.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

// Function 2007 is Dashboard; bit 1 is "View dashboard".
const DASHBOARD_FUNCTION = 2007;

async function signIn(page: Page, email = EMAIL, password = PASSWORD): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label^="Account menu"]')).toBeVisible({ timeout: 45_000 });
}

async function serverViewerMask(): Promise<number | null> {
  return findRolePermission("viewer", DASHBOARD_FUNCTION);
}

const VIEWER_EMAIL = "e2e.viewer@lusaka.test";
const VIEWER_PASSWORD = "E2eViewer2026!";

let viewerId: string | null = null;

test.describe("role permissions", () => {
  test.beforeAll(async () => {
    const viewer = await ensureStoreUser({
      email: VIEWER_EMAIL,
      password: VIEWER_PASSWORD,
      fullName: "E2E Viewer",
      role: "viewer",
    });
    viewerId = viewer.id;
  });

  test.afterAll(async () => {
    // The store starts with no viewer rows, which means the built-in defaults.
    await deleteRolePermissions("viewer");
    if (viewerId) {
      await deleteManagedUser(VIEWER_EMAIL);
    }
  });

  test("edits viewer access offline and syncs when back online", async ({ page, context }) => {
    // Hold the online refresh in flight so an edit made while it loads is not
    // silently overwritten when it lands.
    await page.route("**/rest/v1/role_permissions*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });

    await signIn(page);

    await page.getByRole("button", { name: "Users", exact: true }).click();
    await expect(page.getByRole("button", { name: "Role permissions", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Role permissions", exact: true }).click();

    // Use the viewer role so the test never disturbs cashier flows.
    await page.getByRole("button", { name: "Viewer", exact: true }).click();
    const dashboardView = page.getByLabel("View dashboard", { exact: true });
    const dashboardProfit = page.getByLabel("View profit", { exact: true });
    await expect(dashboardView).toBeChecked();
    await expect(dashboardProfit).not.toBeChecked();

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await dashboardView.uncheck();
    await dashboardProfit.check();
    await page.getByRole("button", { name: "Save permissions", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/viewer permissions saved/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // The offline edit must survive a close/reopen of the editor. Wait for the
    // newly enabled bit first: a positive assertion proves the draft has loaded,
    // so the negative assertion below cannot pass on the initial empty draft.
    await page.getByRole("button", { name: "Role permissions", exact: true }).click();
    await page.getByRole("button", { name: "Viewer", exact: true }).click();
    await expect(page.getByLabel("View profit", { exact: true })).toBeChecked();
    await expect(page.getByLabel("View dashboard", { exact: true })).not.toBeChecked();

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    // Only the profit bit remains set (2).
    await expect
      .poll(serverViewerMask, { timeout: 90_000, intervals: [2_000, 3_000, 5_000] })
      .toBe(2);

    // Restore the default so a later run starts from a clean slate.
    await page.getByLabel("View dashboard", { exact: true }).check();
    await page.getByLabel("View profit", { exact: true }).uncheck();
    await page.getByRole("button", { name: "Save permissions", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/viewer permissions saved/i)).toBeVisible({ timeout: 20_000 });

    await expect
      .poll(serverViewerMask, { timeout: 90_000, intervals: [2_000, 3_000, 5_000] })
      .toBe(1);
  });

  test("a role with no screens cannot fall through to the register, even offline", async ({ browser }) => {
    // Turn off the viewer's only screen (Dashboard).
    await setRolePermission("viewer", DASHBOARD_FUNCTION, 0);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signIn(page, VIEWER_EMAIL, VIEWER_PASSWORD);

    // The online pull applies the rule, so the viewer has no screens left.
    await expect(page.getByText(/no access/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Register", exact: true })).toHaveCount(0);

    // The same rule must hold from the local cache when the backend is
    // unreachable. The dev server still serves the shell, like Electron does.
    await context.route("**/rest/v1/**", (route) => route.abort());
    await context.route("**/auth/v1/**", (route) => route.abort());
    await page.reload();
    await expect(page.getByText(/no access/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Register", exact: true })).toHaveCount(0);

    await context.close();
  });
});

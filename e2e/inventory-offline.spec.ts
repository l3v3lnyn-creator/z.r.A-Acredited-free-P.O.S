import { test, expect, type Page } from "@playwright/test";
import {
  deleteProductById,
  listStockAdjustments,
  listStockMovements,
  seedProduct,
  stockQuantityForProduct,
} from "./support/backend";

/**
 * Offline inventory adjustments.
 *
 * The Adjust dialog and inline quantity edits used to write stock_levels and
 * stock_adjustments straight to PostgREST, so they failed with
 * "TypeError: Failed to fetch" on a till with no network. They now apply to
 * Dexie and drain as stock_movement ops, and the server keeps the readable
 * adjustment history.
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

test.describe("offline inventory adjustments", () => {
  const plu = `E2E-INV-${Date.now()}`;
  const name = `E2E Stock Item ${plu.slice(-5)}`;
  let productId = "";

  test.beforeAll(async () => {
    productId = await seedProduct({ plu, name, sellingIncl: 20, costPrice: 10 });
  });

  test.afterAll(async () => {
    await deleteProductById(productId);
  });

  test("adjusts stock with no network and syncs when back online", async ({ page, context }) => {
    await signIn(page, "Inventory");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();
    await page.getByRole("button", { name: "All Inventory", exact: true }).click();

    const search = page.getByPlaceholder("Search by name or PLU…");
    await search.fill(plu);
    const row = page.getByRole("row").filter({ hasText: plu });
    await expect(row).toBeVisible({ timeout: 60_000 });

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await row.getByRole("button", { name: "Adjust", exact: true }).click();
    await page.getByRole("dialog").locator('input[type="number"]').fill("5");
    await page.getByRole("dialog").getByRole("button", { name: "Save adjustment", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/stock adjusted/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // The row reflects the new quantity immediately, from Dexie.
    await search.fill(plu);
    await expect(page.getByRole("row").filter({ hasText: plu })).toContainText("5", { timeout: 20_000 });

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    await expect
      .poll(
        async () => {
          const rows = await listStockMovements(productId, "delta,reason", "created_at.asc", 1);
          return rows[0] ? { delta: Number(rows[0].delta), reason: rows[0].reason } : null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toEqual({ delta: 5, reason: "restock" });

    await expect
      .poll(
        async () => stockQuantityForProduct(productId),
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(5);

    const adjustments = await listStockAdjustments(productId);
    expect(adjustments.length).toBe(1);
    expect(adjustments[0].reason_code).toBe("restock");
    expect(Number(adjustments[0].quantity_change)).toBe(5);
  });
});

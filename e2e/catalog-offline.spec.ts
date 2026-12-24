import { test, expect, type Page } from "@playwright/test";
import {
  deleteProductsByPlu,
  deleteRows,
  findProductByPlu,
  listStockMovements,
  select,
  setBusinessMode,
  stockQuantityForProduct,
} from "./support/backend";

/**
 * Offline catalogue editing.
 *
 * Products and menu items used to write straight to PostgREST, so saving one
 * with the network down threw "TypeError: Failed to fetch". They now save to
 * Dexie and drain through the outbox. These tests take the network away, edit
 * a row, and then assert the row reaches Supabase once the link returns.
 *
 * Every row is created on the real test store and removed again in afterAll.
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

test.describe("offline products", () => {
  const plu = `E2E-PRD-${Date.now()}`;
  const name = `E2E Offline Product ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await deleteProductsByPlu([plu]);
  });

  test("creates a product and its opening stock with no network", async ({ page, context }) => {
    await signIn(page, "Products");
    await page.getByRole("button", { name: "Products", exact: true }).click();
    await page.getByRole("button", { name: "+ New", exact: true }).click();

    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("12.50");
    await page.getByLabel("Product stock").fill("7");

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // Editing the same row offline must also work and keep the new price.
    await page.getByRole("row").filter({ hasText: plu }).getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Product price").fill("15.75");
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product updated/i)).toBeVisible({ timeout: 20_000 });

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    await expect
      .poll(
        async () => {
          const rows = await findProductByPlu<{ id: string; name: string; selling_incl: string; reorder_point: string }>(
            plu,
            "id,name,selling_incl,reorder_point",
          );
          return rows[0] ?? null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toMatchObject({ name });

    const rows = await findProductByPlu<{ id: string; name: string; selling_incl: string }>(
      plu,
      "id,name,selling_incl",
    );
    const row = rows[0];
    expect(Number(row.selling_incl)).toBeCloseTo(15.75, 2);

    await expect
      .poll(
        async () => stockQuantityForProduct(row.id),
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(7);

    const movements = await listStockMovements(row.id, "delta,reason");
    expect(movements.length).toBeGreaterThan(0);
    expect(Number(movements[0].delta)).toBe(7);
  });
});

test.describe("offline menu items", () => {
  const plu = `E2E-MNU-${Date.now()}`;
  const name = `E2E Offline Dish ${plu.slice(-5)}`;

  test.beforeAll(async () => {
    await setBusinessMode("hospitality");
  });

  test.afterAll(async () => {
    try {
      await deleteRows("menu_items", { plu: `eq.${plu}` });
      await deleteRows("menu_categories", { name: "eq.E2E Offline Category" });
    } finally {
      // The shared test store defaults to retail; always put it back, even if
      // this spec started from a store another run left in hospitality.
      await setBusinessMode("retail");
    }
  });

  test("creates a menu item with no network", async ({ page, context }) => {
    await signIn(page, "Front Desk");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("button", { name: "+ New Item", exact: true }).first().click();

    await page.getByLabel("Menu item name").fill(name);
    await page.getByLabel("Menu item PLU").fill(plu);
    await page.getByLabel("Menu item price").fill("45");

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await page.getByRole("button", { name: "Create item", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/menu item created/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    await expect
      .poll(
        async () => {
          const rows = await select<{ id: string; name: string; price: string }>("menu_items", {
            select: "id,name,price",
            plu: `eq.${plu}`,
            limit: 1,
          });
          return rows[0] ?? null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toMatchObject({ name });

    const menuRows = await select<{ id: string; name: string; price: string }>("menu_items", {
      select: "id,name,price",
      plu: `eq.${plu}`,
      limit: 1,
    });
    expect(Number(menuRows[0].price)).toBeCloseTo(45, 2);
  });
});

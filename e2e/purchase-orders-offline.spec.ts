import { test, expect, type Page } from "@playwright/test";
import {
  deleteProductById,
  deletePurchaseOrdersByNotes,
  findPurchaseOrder,
  findPurchaseOrderItems,
  listStockMovements,
  seedProduct,
  stockQuantityForProduct,
} from "./support/backend";

/**
 * Offline purchase orders.
 *
 * Creating and receiving a PO used to write purchase_orders,
 * purchase_order_items, stock_levels and stock_adjustments straight to
 * PostgREST, so both failed with "TypeError: Failed to fetch" with no network.
 * They now apply to Dexie and drain as purchase_order / purchase_order_item
 * ops (stock still moves through stock_movement).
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

test.describe("offline purchase orders", () => {
  const plu = `E2E-PO-${Date.now()}`;
  const name = `E2E PO Item ${plu.slice(-5)}`;
  const notes = `E2E PO ${plu}`;
  let productId = "";

  test.beforeAll(async () => {
    productId = await seedProduct({ plu, name, sellingIncl: 20, costPrice: 10 });
  });

  test.afterAll(async () => {
    await deletePurchaseOrdersByNotes(notes);
    await deleteProductById(productId);
  });

  test("creates and receives a purchase order with no network", async ({ page, context }) => {
    await signIn(page, "Inventory");
    await page.getByRole("button", { name: "Inventory", exact: true }).click();

    // Warm the local catalogue so the PO line picker has the seeded product
    // before the network is cut.
    await page.getByRole("button", { name: "All Inventory", exact: true }).click();
    await page.getByPlaceholder("Search by name or PLU…").fill(plu);
    await expect(page.getByRole("row").filter({ hasText: plu })).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "Purchase Orders", exact: true }).click();

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);

    await page.getByRole("button", { name: "New order", exact: true }).first().click();
    const create = page.getByRole("dialog");
    await create.getByRole("button", { name: "Add line", exact: true }).click();

    const productSelect = create.locator("select").filter({ hasText: "Select product…" });
    await expect(productSelect.locator("option").filter({ hasText: name })).toHaveCount(1, { timeout: 30_000 });
    await productSelect.selectOption({ label: name });

    await create.locator('input[type="number"]').nth(0).fill("3");
    await create.locator('input[type="number"]').nth(1).fill("10");
    await create.getByPlaceholder("Optional").fill(notes);
    await create.getByRole("button", { name: "Create order", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/purchase order created/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // The new order is at the top of the local list.
    const row = page.locator("tbody tr").first();
    await expect(row).toContainText("Draft", { timeout: 20_000 });
    const poNumber = (await row.locator("td").first().innerText()).trim();
    expect(poNumber).toMatch(/^PO-/);
    await row.click();

    const receive = page.getByRole("dialog");
    await expect(receive.getByText(name)).toBeVisible({ timeout: 20_000 });
    await receive.locator('input[type="number"]').fill("3");
    await receive.getByRole("button", { name: "Receive items", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/order fully received/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    await expect
      .poll(
        async () => {
          const rows = await findPurchaseOrder<{ id: string; status: string; total: string }>(
            poNumber,
            "id,status,total",
          );
          return rows[0] ? { status: rows[0].status, total: Number(rows[0].total) } : null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toEqual({ status: "received", total: 30 });

    await expect
      .poll(
        async () => {
          const orders = await findPurchaseOrder<{ id: string }>(poNumber, "id");
          if (!orders[0]) return null;
          const items = await findPurchaseOrderItems<{ quantity_received: string }>(
            orders[0].id,
            "quantity_received",
          );
          return items[0] ? Number(items[0].quantity_received) : null;
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(3);

    await expect
      .poll(
        async () => {
          const rows = await listStockMovements(productId, "delta,reason", "created_at.asc", 1);
          return rows[0] ? { delta: Number(rows[0].delta), reason: rows[0].reason } : null;
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toEqual({ delta: 3, reason: "restock" });

    await expect
      .poll(
        async () => stockQuantityForProduct(productId),
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(3);
  });
});

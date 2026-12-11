import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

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
const STORE_ID = "54f24e3d-90ec-4443-9b57-a44073f17769";
const PROJECT_REF = "xphsiaksleeqvnaysmsv";
const PAT_FILE =
  process.env.E2E_PAT_FILE ??
  [
    `${process.env.USERPROFILE ?? ""}\\Desktop\\NyN\\New Text Document.txt`,
    "C:\\Users\\CHOLAR\\Desktop\\NyN\\New Text Document.txt",
    "D:\\Users\\CHOLAR\\Desktop\\NyN\\New Text Document.txt",
  ].find((candidate) => fs.existsSync(candidate)) ??
  "";

function managementToken(): string | null {
  try {
    const line = fs
      .readFileSync(PAT_FILE, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith("sbp_"));
    return line ?? null;
  } catch {
    return null;
  }
}

async function managementQuery(query: string): Promise<unknown> {
  const pat = managementToken();
  if (!pat) return null;
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${pat}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`Management query failed (${res.status}): ${await res.text()}`);
  return res.json();
}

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
    const rows = (await managementQuery(`
      insert into public.zra_products (
        store_id, localid, plu, name, type, vat_cat, selling_incl, department,
        archive, stock_quantity, cost_price, item_status
      ) values (
        '${STORE_ID}', '${plu}', '${plu}', '${name}', 'singleItem', 'STANDARD_RATED',
        20, 'E2E', false, 0, 10, 'PENDING'
      )
      returning id;
    `)) as Array<{ id: string }> | null;
    productId = rows?.[0]?.id ?? "";
  });

  test.afterAll(async () => {
    await managementQuery(`
      delete from public.purchase_order_items
      where purchase_order_id in (select id from public.purchase_orders where notes = '${notes}');
      delete from public.purchase_orders where notes = '${notes}';
      delete from public.stock_movements where product_id = '${productId}';
      delete from public.stock_levels where product_id = '${productId}';
      delete from public.stock_adjustments where product_id = '${productId}';
      delete from public.zra_products where id = '${productId}';
    `);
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
          const rows = (await managementQuery(
            `select status, total::text as total from public.purchase_orders where po_number = '${poNumber}' limit 1;`,
          )) as Array<{ status: string; total: string }> | null;
          return rows?.[0] ? { status: rows[0].status, total: Number(rows[0].total) } : null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toEqual({ status: "received", total: 30 });

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select quantity_received::text as received from public.purchase_order_items
             where purchase_order_id = (select id from public.purchase_orders where po_number = '${poNumber}' limit 1)
             limit 1;`,
          )) as Array<{ received: string }> | null;
          return rows?.[0] ? Number(rows[0].received) : null;
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(3);

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select delta::text as delta, reason from public.stock_movements
             where product_id = '${productId}' order by created_at limit 1;`,
          )) as Array<{ delta: string; reason: string }> | null;
          return rows?.[0] ? { delta: Number(rows[0].delta), reason: rows[0].reason } : null;
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toEqual({ delta: 3, reason: "restock" });

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select coalesce(sum(quantity), 0)::text as qty from public.stock_levels where product_id = '${productId}';`,
          )) as Array<{ qty: string }> | null;
          return Number(rows?.[0]?.qty ?? 0);
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(3);
  });
});

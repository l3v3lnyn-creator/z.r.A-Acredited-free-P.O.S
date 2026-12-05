import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Offline hospitality flow.
 *
 * Proves that a walk-in order can be taken, sent to the kitchen and settled
 * with the network switched off, and that the queue drains into Supabase once
 * the connection returns.
 *
 * The suite talks to the real test store, so every row it creates is removed
 * again in `afterAll` through the Supabase Management API.
 */

const EMAIL = process.env.E2E_EMAIL ?? "llmulengachola@gmail.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "Lusaka2026!";
const PROJECT_REF = "xphsiaksleeqvnaysmsv";
const STORE_ID = "54f24e3d-90ec-4443-9b57-a44073f17769";
const PAT_FILE = "C:\\Users\\CHOLAR\\Desktop\\NyN\\New Text Document.txt";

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

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Front Desk", exact: true })).toBeVisible({ timeout: 45_000 });
}

test.describe("hospitality offline flow", () => {
  const createdOrderNumbers: string[] = [];
  let originalMode: string | null = null;

  test.beforeAll(async () => {
    // The shared test store defaults to retail. Switch it to hospitality for
    // the duration of the run and restore whatever was there afterwards.
    const rows = (await managementQuery(
      `select business_mode from public.other_settings where store_id = '${STORE_ID}' limit 1;`,
    )) as Array<{ business_mode: string | null }> | null;
    originalMode = rows?.[0]?.business_mode ?? null;
    await managementQuery(
      `update public.other_settings set business_mode = 'hospitality' where store_id = '${STORE_ID}';`,
    );
  });

  test.afterAll(async () => {
    try {
      if (createdOrderNumbers.length > 0) {
        const list = createdOrderNumbers.map((n) => `'${n.replace(/'/g, "''")}'`).join(",");
        await managementQuery(`
          delete from public.sale_payments where invoice_id in (
            select invoice_id from public.restaurant_orders where order_number in (${list}) and invoice_id is not null
          );
          delete from public.zra_invoices where id in (
            select invoice_id from public.restaurant_orders where order_number in (${list}) and invoice_id is not null
          );
          delete from public.restaurant_order_items where order_id in (
            select id from public.restaurant_orders where order_number in (${list})
          );
          delete from public.restaurant_orders where order_number in (${list});
        `);
      }
    } finally {
      // Always put the store's environment back, even if cleanup failed.
      if (originalMode) {
        await managementQuery(
          `update public.other_settings set business_mode = '${originalMode.replace(/'/g, "''")}' where store_id = '${STORE_ID}';`,
        );
      }
    }
  });

  test("take, send and settle a walk-in order with no network", async ({ page, context }) => {
    await signIn(page);

    // Warm the lazy-loaded Kitchen chunk while the dev server is still
    // reachable; in the packaged app every chunk is local.
    await page.getByRole("button", { name: "Kitchen", exact: true }).click();
    await expect(page.getByRole("button", { name: "Front Desk", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Front Desk", exact: true }).click();

    // Let the first pull finish so the menu is in Dexie before we cut the link.
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    const firstItem = page.locator('button[aria-label^="Add "][aria-label$=" to order"]').first();
    await expect(firstItem).toBeVisible({ timeout: 45_000 });
    const itemLabel = (await firstItem.getAttribute("aria-label")) ?? "Add item to order";
    const itemName = itemLabel.replace(/^Add /, "").replace(/ to order$/, "");

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);

    await firstItem.click();
    await page.getByRole("button", { name: "Send order to kitchen" }).click();
    await expect(page.locator(".toast-stack").getByText(/sent to kitchen/i)).toBeVisible();

    // The kitchen display reads Dexie, so the view must render while offline.
    await page.getByRole("button", { name: "Kitchen", exact: true }).click();
    await expect(page.getByRole("button", { name: "Front Desk", exact: true })).toBeVisible();

    // Re-open the newest walk-in ticket from the floor and settle it offline.
    await page.getByRole("button", { name: "Front Desk", exact: true }).click();
    const walkInCard = page.locator('button[aria-label^="Open Walk-in order"]').last();
    await expect(walkInCard).toBeVisible({ timeout: 20_000 });
    const cardLabel = (await walkInCard.getAttribute("aria-label")) ?? "";
    const orderNumber = /ORD-\d{8}-\d{3}/.exec(cardLabel)?.[0] ?? "";
    expect(orderNumber, `order number on the floor card: ${cardLabel}`).toMatch(/^ORD-/);
    createdOrderNumbers.push(orderNumber);
    await walkInCard.click();
    await page.getByRole("button", { name: /^Charge / }).first().click();
    await expect(page.getByRole("heading", { name: "Settle Order" })).toBeVisible();
    await page.getByRole("button", { name: /Confirm & fiscalise/ }).click();

    const settledToast = page.locator(".toast-stack").getByText(/settled on this device/i);
    await expect(settledToast).toBeVisible({ timeout: 30_000 });
    const toastText = (await settledToast.textContent()) ?? "";
    expect(toastText).toContain(orderNumber);

    // No network error may surface while working offline.
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    // The online event wakes the sync engine; poll the server for the result.
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select status, invoice_id, total, table_number from public.restaurant_orders where order_number = '${orderNumber}' limit 1;`,
          )) as Array<{ status: string; invoice_id: string | null; total: number; table_number: string }> | null;
          return rows?.[0] ?? null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toMatchObject({ status: "paid", table_number: "Takeaway" });

    const row = ((await managementQuery(
      `select status, invoice_id, total from public.restaurant_orders where order_number = '${orderNumber}' limit 1;`,
    )) as Array<{ status: string; invoice_id: string | null; total: number }>)[0];
    expect(row.invoice_id).toBeTruthy();
    expect(Number(row.total)).toBeGreaterThan(0);

    const invoice = (await managementQuery(
      `select id, sale_status, tot_amt from public.zra_invoices where id = '${row.invoice_id}' limit 1;`,
    )) as Array<{ id: string; sale_status: string; tot_amt: number }>;
    expect(invoice[0]?.sale_status).toBe("not_required");
    expect(Number(invoice[0]?.tot_amt)).toBeCloseTo(Number(row.total), 2);

    const items = (await managementQuery(
      `select product_name, quantity, status from public.restaurant_order_items where order_id = (
        select id from public.restaurant_orders where order_number = '${orderNumber}' limit 1
      );`,
    )) as Array<{ product_name: string; quantity: number; status: string }>;
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].product_name).toBe(itemName);
    expect(items.every((i) => i.status === "served")).toBe(true);
  });
});

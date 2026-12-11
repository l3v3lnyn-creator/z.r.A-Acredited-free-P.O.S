import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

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

async function setBusinessMode(mode: string): Promise<void> {
  await managementQuery(
    `update public.other_settings set business_mode = '${mode}' where store_id = '${STORE_ID}';`,
  );
}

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
    await managementQuery(`
      delete from public.stock_movements where product_id in (
        select id from public.zra_products where plu = '${plu}'
      );
      delete from public.stock_levels where product_id in (
        select id from public.zra_products where plu = '${plu}'
      );
      delete from public.zra_products where plu = '${plu}';
    `);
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
          const rows = (await managementQuery(
            `select id, name, selling_incl, reorder_point from public.zra_products where plu = '${plu}' limit 1;`,
          )) as Array<{ id: string; name: string; selling_incl: string; reorder_point: string }> | null;
          return rows?.[0] ?? null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toMatchObject({ name });

    const row = ((await managementQuery(
      `select id, name, selling_incl from public.zra_products where plu = '${plu}' limit 1;`,
    )) as Array<{ id: string; name: string; selling_incl: string }>)[0];
    expect(Number(row.selling_incl)).toBeCloseTo(15.75, 2);

    await expect
      .poll(
        async () => {
          const levels = (await managementQuery(
            `select coalesce(sum(quantity), 0)::text as qty from public.stock_levels where product_id = '${row.id}';`,
          )) as Array<{ qty: string }> | null;
          return Number(levels?.[0]?.qty ?? 0);
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(7);

    const movements = (await managementQuery(
      `select delta, reason from public.stock_movements where product_id = '${row.id}';`,
    )) as Array<{ delta: string; reason: string }>;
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
      await managementQuery(`
        delete from public.menu_items where plu = '${plu}';
        delete from public.menu_categories where name = 'E2E Offline Category';
      `);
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
          const rows = (await managementQuery(
            `select id, name, price from public.menu_items where plu = '${plu}' limit 1;`,
          )) as Array<{ id: string; name: string; price: string }> | null;
          return rows?.[0] ?? null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toMatchObject({ name });

    const row = ((await managementQuery(
      `select id, name, price from public.menu_items where plu = '${plu}' limit 1;`,
    )) as Array<{ id: string; name: string; price: string }>)[0];
    expect(Number(row.price)).toBeCloseTo(45, 2);
  });
});

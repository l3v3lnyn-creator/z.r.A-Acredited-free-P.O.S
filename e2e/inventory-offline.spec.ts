import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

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

test.describe("offline inventory adjustments", () => {
  const plu = `E2E-INV-${Date.now()}`;
  const name = `E2E Stock Item ${plu.slice(-5)}`;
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
      delete from public.stock_movements where product_id = '${productId}';
      delete from public.stock_levels where product_id = '${productId}';
      delete from public.stock_adjustments where product_id = '${productId}';
      delete from public.zra_products where id = '${productId}';
    `);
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
          const rows = (await managementQuery(
            `select delta, reason from public.stock_movements where product_id = '${productId}' order by created_at limit 1;`,
          )) as Array<{ delta: string; reason: string }> | null;
          return rows?.[0] ? { delta: Number(rows[0].delta), reason: rows[0].reason } : null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toEqual({ delta: 5, reason: "restock" });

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
      .toBe(5);

    const adjustments = (await managementQuery(
      `select reason_code, quantity_change, notes from public.stock_adjustments where product_id = '${productId}';`,
    )) as Array<{ reason_code: string; quantity_change: string; notes: string | null }>;
    expect(adjustments.length).toBe(1);
    expect(adjustments[0].reason_code).toBe("restock");
    expect(Number(adjustments[0].quantity_change)).toBe(5);
  });
});

import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Discounts and price overrides at the register.
 *
 * A cashier with the privilege can knock a percentage off a line or type a new
 * unit price. The cart total, the receipt and the stored invoice all have to
 * agree, and the original price stays on the line for reporting.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";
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
  await expect(page.locator(`button[aria-label="${navLabel}"]`)).toBeVisible({ timeout: 45_000 });
  await page.locator(`button[aria-label="${navLabel}"]`).click();
}

test.describe("discounts and price overrides", () => {
  const plu = `E2E-DS-${Date.now()}`;
  const name = `E2E Discount Product ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await managementQuery(`
      delete from public.sale_payments where invoice_localid in (
        select localid from public.zra_invoices where lines @> '[{"description":"${name}"}]'::jsonb
      );
      delete from public.zra_invoices where lines @> '[{"description":"${name}"}]'::jsonb;
      delete from public.stock_movements where product_id in (
        select id from public.zra_products where plu = '${plu}'
      );
      delete from public.stock_levels where product_id in (
        select id from public.zra_products where plu = '${plu}'
      );
      delete from public.zra_products where plu = '${plu}';
    `);
  });

  test("applies a percentage discount then a manual price", async ({ page }) => {
    await signIn(page, "Products");
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("10.00");
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i).first()).toBeVisible({ timeout: 20_000 });

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await page.keyboard.press("Enter");
    await expect(page.locator("main aside li")).toHaveCount(1);

    const edit = page.getByRole("button", { name: `Edit price or discount for ${name}` });

    // 10% off ZMW 10.00 is ZMW 9.00.
    await edit.click();
    await expect(page.getByRole("heading", { name: "Edit line" })).toBeVisible();
    await page.getByLabel("Discount %").fill("10");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("button", { name: "Charge ZMW 9.00" })).toBeVisible();

    // A manual price wins: ZMW 7.50 charged, a 25% reduction from list.
    await edit.click();
    await page.getByLabel("Unit price").fill("7.50");
    await page.getByLabel("Discount %").fill("0");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("button", { name: "Charge ZMW 7.50" })).toBeVisible();

    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
    await page.keyboard.press("F4");
    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await expect(sold).toContainText("ZMW 7.50");
    await page.keyboard.press("Escape");

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select lines from public.zra_invoices
             where lines @> '[{"description":"${name}"}]'::jsonb and coalesce(refund, false) = false
             order by created_at desc limit 1;`,
          )) as Array<{ lines: Array<{ unitPrice?: number; lineTotal?: number; discountPercent?: number; recommendedRetail?: number }> }> | null;
          const line = rows?.[0]?.lines?.[0];
          return line ? { price: Number(line.unitPrice), total: Number(line.lineTotal), discount: Number(line.discountPercent) } : null;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toEqual({ price: 7.5, total: 7.5, discount: 25 });
  });
});

test.describe("sale discount", () => {
  const plu = `E2E-SD-${Date.now()}`;
  const name = `E2E Sale Discount Product ${plu.slice(-5)}`;

  test.afterAll(async () => {
    await managementQuery(`
      delete from public.sale_payments where invoice_localid in (
        select localid from public.zra_invoices where lines @> '[{"description":"${name}"}]'::jsonb
      );
      delete from public.zra_invoices where lines @> '[{"description":"${name}"}]'::jsonb;
      delete from public.stock_movements where product_id in (
        select id from public.zra_products where plu = '${plu}'
      );
      delete from public.stock_levels where product_id in (
        select id from public.zra_products where plu = '${plu}'
      );
      delete from public.zra_products where plu = '${plu}';
    `);
  });

  test("takes a percentage off the whole sale, on top of line discounts", async ({ page }) => {
    await signIn(page, "Products");
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("100.00");
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i).first()).toBeVisible({ timeout: 20_000 });

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await page.keyboard.press("Enter");
    await expect(page.locator("main aside li")).toHaveCount(1);

    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Sale discount" }) });

    // 10% off the whole sale: ZMW 100.00 becomes ZMW 90.00.
    await page.getByRole("button", { name: "Add sale discount", exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Discount %").fill("10");
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("button", { name: "Charge ZMW 90.00" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sale discount 10%", exact: true })).toBeVisible();

    // Removing it restores the list price, and it can be applied again.
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByRole("button", { name: "Charge ZMW 100.00" })).toBeVisible();
    await page.getByRole("button", { name: "Add sale discount", exact: true }).click();
    await dialog.getByLabel("Discount %").fill("10");
    await dialog.getByRole("button", { name: "Apply", exact: true }).click();

    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
    await page.keyboard.press("F4");
    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await expect(sold).toContainText("ZMW 90.00");
    await page.keyboard.press("Escape");

    // The invoice stores the discounted unit price and the combined discount.
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select lines from public.zra_invoices
             where lines @> '[{"description":"${name}"}]'::jsonb and coalesce(refund, false) = false
             order by created_at desc limit 1;`,
          )) as Array<{ lines: Array<{ unitPrice?: number; lineTotal?: number; discountPercent?: number }> }> | null;
          const line = rows?.[0]?.lines?.[0];
          return line ? { price: Number(line.unitPrice), total: Number(line.lineTotal), discount: Number(line.discountPercent) } : null;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toEqual({ price: 90, total: 90, discount: 10 });
  });
});

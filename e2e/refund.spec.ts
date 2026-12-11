import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Refunds / returns.
 *
 * A completed sale must be returnable without deleting the original receipt.
 * The return creates a credit note linked to the sale, puts the stock back and
 * leaves the original sale visible in history.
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

test.describe("refunds and returns", () => {
  const plu = `E2E-RF-${Date.now()}`;
  const name = `E2E Refund Product ${plu.slice(-5)}`;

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

  test("refunds one line and restores stock", async ({ page }) => {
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

    // Sell two, paid in cash.
    await page.locator("main aside li").first().getByLabel(`Increase ${name}`).click();
    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
    await page.keyboard.press("F4");
    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(sold).toBeHidden();

    // Open the sale and return one unit.
    await page.locator('button[aria-label="Sales"]').click();
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });
    await page.locator("table tbody tr").first().click();
    await expect(page.getByRole("dialog").filter({ hasText: "Receipt" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("dialog").getByText(name, { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "Refund", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Refund sale" })).toBeVisible();
    await page.getByLabel(`Refund quantity for ${name}`).fill("1");
    await page.getByLabel("Refund reason").fill("E2E customer return");
    await page.getByRole("button", { name: "Issue refund", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/refund/i).first()).toBeVisible({ timeout: 30_000 });

    // The credit note is a refund row linked to the original sale.
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select refund, original_invoice_id, tot_amt from public.zra_invoices
             where lines @> '[{"description":"${name}"}]'::jsonb and refund = true
             order by created_at desc limit 1;`,
          )) as Array<{ refund: boolean; original_invoice_id: string | null; tot_amt: string }> | null;
          return rows?.[0]?.original_invoice_id ? Number(rows[0].tot_amt) : 0;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(10);

    // Two sold, one returned: stock is back to four.
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select stock_quantity from public.zra_products where plu = '${plu}' limit 1;`,
          )) as Array<{ stock_quantity: string }> | null;
          return Number(rows?.[0]?.stock_quantity ?? -1);
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(4);
  });
});

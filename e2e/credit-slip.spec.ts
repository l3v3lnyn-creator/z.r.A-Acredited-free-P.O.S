import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Credit slip (pay later).
 *
 * A customer takes goods on account. The receipt screen offers a printable
 * slip that repeats the items and shows what has been paid and what is still
 * owed. The print bridge is replaced with a fake so the slip HTML is captured
 * instead of opening the system dialog.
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

test.describe("credit slip", () => {
  const plu = `E2E-CS-${Date.now()}`;
  const name = `E2E Credit Slip Product ${plu.slice(-5)}`;
  const customer = `E2E Credit Slip Customer ${plu.slice(-5)}`;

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
      delete from public.customers where name = '${customer}';
    `);
  });

  test("prints an on-account slip with the deposit and the balance", async ({ page }) => {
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

    await page.keyboard.press("F2");
    const checkout = page.getByRole("dialog").filter({ hasText: "Complete sale" });
    await expect(checkout).toBeVisible();

    await checkout.getByRole("button", { name: "Credit", exact: true }).click();
    await checkout.getByLabel("New customer name").fill(customer);
    await checkout.getByRole("button", { name: "Add", exact: true }).click();
    await expect(checkout.getByLabel("Customer account")).not.toHaveValue("", { timeout: 20_000 });
    await checkout.getByLabel("Deposit now").fill("40.00");
    await checkout.getByRole("button", { name: "Confirm & fiscalise", exact: true }).click();

    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await expect(sold).toContainText("Balance due:");
    await expect(sold).toContainText("ZMW 60.00");

    // Capture the slip instead of opening the Windows print dialog.
    await page.evaluate(() => {
      (window as unknown as { __slipHtml: string | null }).__slipHtml = null;
      (window as unknown as { pos: unknown }).pos = {
        isDesktop: true,
        platform: "win32",
        printHtml: async (html: string) => {
          (window as unknown as { __slipHtml: string | null }).__slipHtml = html;
          return { ok: true };
        },
      };
    });

    await sold.getByRole("button", { name: "Print credit slip", exact: true }).click();
    await expect(sold.getByText("Credit slip sent")).toBeVisible({ timeout: 20_000 });

    const html = await page.evaluate(() => (window as unknown as { __slipHtml: string | null }).__slipHtml ?? "");
    expect(html).toContain("CREDIT SLIP");
    expect(html).toContain(customer);
    expect(html).toContain(name);
    // 100 total, 40 deposit, 60 outstanding.
    expect(html).toContain("Paid to date");
    expect(html).toContain("ZMW 40.00");
    expect(html).toContain("BALANCE DUE");
    expect(html).toContain("ZMW 60.00");
    expect(html).toContain("Customer signature");
  });
});

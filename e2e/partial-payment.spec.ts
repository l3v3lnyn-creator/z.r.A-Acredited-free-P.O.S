import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Credit sales and part payments.
 *
 * A sale can go on a customer's account, then be settled in pieces. Each
 * payment must lower the balance without closing the sale, and the last one
 * must clear it.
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

test.describe("credit sales and part payments", () => {
  const plu = `E2E-PP-${Date.now()}`;
  const name = `E2E Part Pay Product ${plu.slice(-5)}`;
  const customer = `E2E Part Pay Customer ${plu.slice(-5)}`;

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

  test("takes a deposit, then settles the balance in two payments", async ({ page }) => {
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

    await checkout.getByRole("button", { name: "Confirm & fiscalise", exact: true }).click();
    const sold = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(sold).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(sold).toBeHidden();

    // Pay 40 of the 100 owed.
    await page.locator('button[aria-label="Sales"]').click();
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });
    await page.locator("table tbody tr").first().click();
    const receipt = page.getByRole("dialog").filter({ hasText: "Receipt" });
    await expect(receipt).toBeVisible({ timeout: 20_000 });
    await receipt.getByRole("button", { name: "Record payment", exact: true }).click();
    const pay = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Record payment" }) });
    await expect(pay.getByLabel("Amount received")).toBeVisible();
    await pay.getByLabel("Amount received").fill("40.00");
    await pay.getByRole("button", { name: "Record payment", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/still due/i).first()).toBeVisible({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select balance_due, payment_status from public.zra_invoices
             where lines @> '[{"description":"${name}"}]'::jsonb and coalesce(refund, false) = false
             order by created_at desc limit 1;`,
          )) as Array<{ balance_due: string; payment_status: string }> | null;
          return rows?.[0] ? { due: Number(rows[0].balance_due), status: rows[0].payment_status } : null;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toEqual({ due: 60, status: "credit" });

    // Settle the remaining 60.
    await page.locator("table tbody tr").first().click();
    const receipt2 = page.getByRole("dialog").filter({ hasText: "Receipt" });
    await expect(receipt2).toBeVisible({ timeout: 20_000 });
    await receipt2.getByRole("button", { name: "Record payment", exact: true }).click();
    const pay2 = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Record payment" }) });
    await expect(pay2.getByLabel("Amount received")).toBeVisible();
    await pay2.getByLabel("Amount received").fill("60.00");
    await pay2.getByRole("button", { name: "Record payment", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/settled in full/i).first()).toBeVisible({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select balance_due, payment_status from public.zra_invoices
             where lines @> '[{"description":"${name}"}]'::jsonb and coalesce(refund, false) = false
             order by created_at desc limit 1;`,
          )) as Array<{ balance_due: string; payment_status: string }> | null;
          return rows?.[0] ? { due: Number(rows[0].balance_due), status: rows[0].payment_status } : null;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toEqual({ due: 0, status: "paid" });

    const paid = (await managementQuery(
      `select coalesce(sum(amount), 0) as paid from public.sale_payments
       where invoice_localid in (
         select localid from public.zra_invoices where lines @> '[{"description":"${name}"}]'::jsonb
       );`,
    )) as Array<{ paid: string }> | null;
    expect(Number(paid?.[0]?.paid ?? 0)).toBe(100);
  });
});

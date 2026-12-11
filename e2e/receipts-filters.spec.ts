import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Receipt history search and filters.
 *
 * The receipt list only had status pills, so finding one sale by its receipt
 * number, cashier or date meant scrolling. It now filters by all three, from
 * the local cache, so it also works on a till with no network.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";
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

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label="Register"]')).toBeVisible({ timeout: 45_000 });
}

test.describe("receipt search and filters", () => {
  let receiptNo = "";

  test.afterAll(async () => {
    if (!receiptNo) return;
    try {
      await managementQuery(
        `delete from public.zra_invoices where store_id = '${STORE_ID}' and local_receipt_no = '${receiptNo}';`,
      );
    } catch {
      // The sale may not have synced yet; leaving it is harmless test data.
    }
  });

  test("finds a sale by receipt number, cashier and date", async ({ page, context }) => {
    await signIn(page);

    // Warm the lazy Management chunk while the dev server is reachable, like
    // the packaged app where every chunk is already local.
    await page.locator('button[aria-label="Management"]').click();
    await expect(page.getByRole("heading", { name: "Management", exact: true })).toBeVisible();
    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });

    await page.locator("main button.card").first().click();
    await page.getByRole("button", { name: /^Charge / }).click();
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();

    // Finish the sale offline: the toast then carries the local receipt number.
    await context.setOffline(true);
    await page.getByRole("button", { name: /Confirm & fiscalise/ }).click();
    const saved = page.locator(".toast-stack").getByText(/sale saved on this device/i);
    await expect(saved).toBeVisible({ timeout: 30_000 });
    const toastText = (await saved.textContent()) ?? "";
    receiptNo = /([A-Z]\d+-\d+)/.exec(toastText)?.[1] ?? "";
    expect(receiptNo, `receipt number in toast: ${toastText}`).toMatch(/^[A-Z]\d+-\d+$/);

    await page.keyboard.press("Escape");
    await context.setOffline(false);

    await page.locator('button[aria-label="Management"]').click();
    await page.getByRole("button", { name: "Receipt History", exact: true }).click();

    const rows = page.locator("tbody tr");
    const search = page.getByLabel("Search receipts", { exact: true });

    // Receipt number.
    await search.fill(receiptNo);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(receiptNo);
    await expect(rows.first()).toContainText("E2E Run");

    // Cashier.
    const cashier = page.getByLabel("Filter by cashier", { exact: true });
    await cashier.selectOption({ label: "cholar dollar" });
    await expect(rows).toHaveCount(0);
    await expect(page.getByText(/no receipts match/i)).toBeVisible();
    await cashier.selectOption({ label: "E2E Run" });
    await expect(rows).toHaveCount(1);

    // Date.
    const today = new Date().toISOString().slice(0, 10);
    const from = page.getByLabel("Receipts from date", { exact: true });
    const to = page.getByLabel("Receipts to date", { exact: true });
    await from.fill(today);
    await to.fill(today);
    await expect(rows).toHaveCount(1);
    await from.fill("2000-01-01");
    await to.fill("2000-01-01");
    await expect(rows).toHaveCount(0);
    await expect(page.getByText(/no receipts match/i)).toBeVisible();
  });
});

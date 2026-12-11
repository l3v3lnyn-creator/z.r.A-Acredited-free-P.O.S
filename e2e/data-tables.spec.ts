import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Data tables.
 *
 * Products and receipts are dense lists that an owner scans for outliers.
 * Clicking a column header must sort it, announce the direction to screen
 * readers, and keep money right-aligned on tabular figures. These tests run
 * against the real cached data, offline-capable, like the rest of the suite.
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

async function columnNumbers(page: Page, nth: number): Promise<number[]> {
  const cells = page.locator(`table tbody tr td:nth-child(${nth})`);
  const texts = await cells.allInnerTexts();
  return texts.map((text) => Number(text.replace(/[^0-9.-]/g, "")));
}

function isSorted(values: number[], direction: "asc" | "desc"): boolean {
  return values.every((value, index) =>
    index === 0 ? true : direction === "asc" ? value >= values[index - 1] : value <= values[index - 1],
  );
}

test.describe("data tables", () => {
  const stamp = Date.now();
  const pluA = `E2E-DT-A-${stamp}`;
  const pluB = `E2E-DT-B-${stamp}`;
  const nameA = `E2E Table A ${String(stamp).slice(-5)}`;
  const nameB = `E2E Table B ${String(stamp).slice(-5)}`;

  test.afterAll(async () => {
    await managementQuery(`
      delete from public.stock_movements where product_id in (
        select id from public.zra_products where plu in ('${pluA}', '${pluB}')
      );
      delete from public.stock_levels where product_id in (
        select id from public.zra_products where plu in ('${pluA}', '${pluB}')
      );
      delete from public.zra_products where plu in ('${pluA}', '${pluB}');
    `);
  });

  async function createProduct(page: Page, name: string, plu: string, price: string): Promise<void> {
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill(price);
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i).first()).toBeVisible({ timeout: 20_000 });
  }

  async function sell(page: Page, plu: string): Promise<void> {
    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await page.keyboard.press("Enter");
    await expect(page.locator("main aside li")).toHaveCount(1);
    await page.keyboard.press("F2");
    await expect(page.getByRole("heading", { name: "Complete sale" })).toBeVisible();
    await page.keyboard.press("F4");
    const dialog = page.getByRole("dialog").filter({ hasText: "Sale completed" });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }

  test("products sort by price both ways", async ({ page }) => {
    await signIn(page, "Products");
    const table = page.locator("table");
    await expect(table).toBeVisible({ timeout: 45_000 });

    const priceHeader = page.getByRole("columnheader", { name: "Price" });
    await priceHeader.getByRole("button").click();
    await expect(priceHeader).toHaveAttribute("aria-sort", "ascending");

    const ascending = await columnNumbers(page, 6);
    expect(ascending.length).toBeGreaterThan(1);
    expect(isSorted(ascending, "asc")).toBe(true);

    await priceHeader.getByRole("button").click();
    await expect(priceHeader).toHaveAttribute("aria-sort", "descending");

    const descending = await columnNumbers(page, 6);
    expect(isSorted(descending, "desc")).toBe(true);
  });

  test("money cells use tabular figures", async ({ page }) => {
    await signIn(page, "Products");
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    const price = page.locator("table tbody tr td:nth-child(6)").first();
    const variant = await price.evaluate((element) => getComputedStyle(element).fontVariantNumeric);
    expect(variant).toContain("tabular-nums");
  });

  test("receipts sort by total both ways", async ({ page }) => {
    await signIn(page, "Products");
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    await createProduct(page, nameA, pluA, "5.00");
    await createProduct(page, nameB, pluB, "25.00");

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.locator("main button.card").first()).toBeVisible({ timeout: 45_000 });
    await sell(page, pluA);
    await sell(page, pluB);

    await page.locator('button[aria-label="Management"]').click();
    await page.getByRole("button", { name: "Receipt History", exact: true }).click();
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });

    const totalHeader = page.getByRole("columnheader", { name: "Total" });
    await totalHeader.getByRole("button").click();
    await expect(totalHeader).toHaveAttribute("aria-sort", "ascending");

    const ascending = await columnNumbers(page, 5);
    expect(isSorted(ascending, "asc")).toBe(true);
    const five = ascending.indexOf(5);
    const twentyFive = ascending.indexOf(25);
    expect(five).toBeGreaterThanOrEqual(0);
    expect(twentyFive).toBeGreaterThan(five);

    await totalHeader.getByRole("button").click();
    await expect(totalHeader).toHaveAttribute("aria-sort", "descending");

    const descending = await columnNumbers(page, 5);
    expect(isSorted(descending, "desc")).toBe(true);
    expect(descending.indexOf(5)).toBeGreaterThan(descending.indexOf(25));
  });
});

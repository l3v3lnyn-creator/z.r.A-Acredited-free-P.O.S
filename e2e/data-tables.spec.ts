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
});

import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Excel report exports.
 *
 * Accountants work in Excel, so every report now offers a real .xlsx download
 * next to the CSV. These tests capture the browser download and check the file
 * is a genuine workbook (ZIP signature) with the expected name.
 */

const EMAIL = process.env.E2E_EMAIL ?? "e2e.run@lusaka.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "E2eLusaka2026!";

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label="Management"]')).toBeVisible({ timeout: 45_000 });
}

async function expectXlsxDownload(page: Page, buttonName: string): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20_000 }),
    page.getByRole("button", { name: buttonName, exact: true }).click(),
  ]);
  const filename = download.suggestedFilename();
  const filePath = await download.path();
  expect(filePath, "download path").toBeTruthy();
  const bytes = fs.readFileSync(filePath!);
  // XLSX files are ZIP archives: "PK\x03\x04".
  expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
  expect(bytes.length).toBeGreaterThan(500);
  return filename;
}

test.describe("excel report exports", () => {
  test("receipt history exports a real workbook and keeps CSV", async ({ page }) => {
    await signIn(page);
    await page.locator('button[aria-label="Management"]').click();
    await page.getByRole("button", { name: "Receipt History", exact: true }).click();

    const excelName = await expectXlsxDownload(page, "Export Excel");
    expect(excelName).toBe("receipts-history.xlsx");

    const [csv] = await Promise.all([
      page.waitForEvent("download", { timeout: 20_000 }),
      page.getByRole("button", { name: "Export CSV", exact: true }).click(),
    ]);
    expect(csv.suggestedFilename()).toBe("receipts-history.csv");
  });

  test("accountant reports export workbooks", async ({ page }) => {
    await signIn(page);
    await page.locator('button[aria-label="Management"]').click();

    const reports: Array<[string, string]> = [
      ["Sales Report", "sales-report.xlsx"],
      ["Company Report", "company-report.xlsx"],
      ["Tax Report", "tax-report.xlsx"],
      ["Staff Report", "staff-report.xlsx"],
      ["Expense Report", "expense-report.xlsx"],
      ["Pay In / Out", "cash-transactions.xlsx"],
    ];

    for (const [tab, expected] of reports) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      const name = await expectXlsxDownload(page, "Export Excel");
      expect(name, `${tab} filename`).toBe(expected);
    }
  });
});

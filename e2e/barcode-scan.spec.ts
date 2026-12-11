import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Barcode checkout.
 *
 * USB and Bluetooth scanners behave like a keyboard: they type the code fast
 * and press Enter. The register used to only listen inside its search box, so
 * a scan did nothing whenever focus had moved. The global listener now catches
 * the sequence anywhere on the till. The camera button covers phones without a
 * hardware scanner.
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

async function signIn(page: Page, navLabel = "Products"): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: navLabel, exact: true })).toBeVisible({ timeout: 45_000 });
}

test.describe("barcode checkout", () => {
  const plu = `E2E-BC-${Date.now()}`;
  const barcode = `9${String(Date.now()).slice(-12)}`;
  const name = `E2E Scan Product ${plu.slice(-5)}`;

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

  test("a scanner sequence adds the product even when focus is outside the search box", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Products", exact: true }).click();
    await page.getByRole("button", { name: "+ New", exact: true }).click();

    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product barcode").fill(barcode);
    await page.getByLabel("Product price").fill("9.99");
    await page.getByLabel("Product stock").fill("5");
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i)).toBeVisible({ timeout: 20_000 });

    // Make sure the row reaches the server before afterAll removes it.
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select id from public.zra_products where plu = '${plu}' limit 1;`,
          )) as Array<{ id: string }> | null;
          return rows?.length ?? 0;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(1);

    await page.locator('button[aria-label="Register"]').click();
    await expect(page.getByRole("button", { name: /^Charge / })).toBeVisible();

    // Ensure the register product list has loaded before typing the barcode
    await page.getByPlaceholder("Search name, PLU or barcode…").fill(plu);
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
    await page.getByPlaceholder("Search name, PLU or barcode…").fill("");

    // Blur the search input: a real scanner sends its keys to whatever has
    // focus, and this is the case the old register missed.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.type(barcode, { delay: 10 });
    await page.keyboard.press("Enter");

    await expect(page.getByLabel(`Quantity for ${name}`, { exact: true })).toHaveValue("1");
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();

    // A busy till can delay the scanner's Enter after the digits. The burst
    // must still count, otherwise a slow moment silently loses the scan.
    await page.keyboard.type(barcode, { delay: 10 });
    await page.waitForTimeout(200);
    await page.keyboard.press("Enter");
    await expect(page.getByLabel(`Quantity for ${name}`, { exact: true })).toHaveValue("2");
  });

  test("an unknown scan is reported instead of being ignored", async ({ page }) => {
    await signIn(page, "Register");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.type("0000000000000", { delay: 10 });
    await page.keyboard.press("Enter");

    await expect(page.locator(".toast-stack").getByText(/no product matches barcode/i)).toBeVisible({ timeout: 10_000 });
  });

  test("the camera scan entry point opens the scanner dialog", async ({ page }) => {
    await signIn(page, "Register");
    await page.getByRole("button", { name: "Scan with camera", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Scan barcode", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
  });
});

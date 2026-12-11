import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Printed Z-report.
 *
 * At shift close the manager prints an end-of-shift slip. The report is built
 * from the same local numbers the Shift Report screen shows, so it works
 * offline. This test replaces the desktop print bridge with a fake that
 * captures the HTML, then checks the slip carries the shift's figures.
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
const STORE_ID = "54f24e3d-90ec-4443-9b57-a44073f17769";
const DAY = "2031-06-01";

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
  await expect(page.locator('button[aria-label="Management"]')).toBeVisible({ timeout: 45_000 });
  await page.locator('button[aria-label="Management"]').click();
}

test.beforeAll(async () => {
  await managementQuery(`
    delete from public.zra_invoices where localid like 'e2e-zreport-%';
    delete from public.cash_transactions where description like 'e2e-zreport-%';
    insert into public.zra_invoices
      (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
    values
      ('${STORE_ID}', 'e2e-zreport-cash', '', 'E2E Run', '[]'::jsonb, 10.00,
       '[{"method":"cash","amount":10.00}]'::jsonb, false, '${DAY}T09:00:00Z'),
      ('${STORE_ID}', 'e2e-zreport-card', '', 'E2E Run', '[]'::jsonb, 10.00,
       '[{"method":"card","amount":10.00}]'::jsonb, false, '${DAY}T09:05:00Z'),
      ('${STORE_ID}', 'e2e-zreport-refund', '', 'E2E Run', '[]'::jsonb, 5.00,
       '[{"method":"cash","amount":5.00}]'::jsonb, true, '${DAY}T09:10:00Z');
    insert into public.cash_transactions
      (store_id, type, amount, category, description, created_at)
    values
      ('${STORE_ID}', 'pay_out', 3.00, 'float', 'e2e-zreport-payout', '${DAY}T09:15:00Z');
  `);
});

test.afterAll(async () => {
  await managementQuery(`
    delete from public.zra_invoices where localid like 'e2e-zreport-%';
    delete from public.cash_transactions where description like 'e2e-zreport-%';
  `);
});

test.describe("printed Z-report", () => {
  test("prints an end-of-shift slip with the shift numbers", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Shift Report", exact: true }).click();
    await page.locator('input[type="date"]').fill(DAY);
    await page.getByLabel("Opening float").fill("100.00");
    await page.getByLabel("Counted cash").fill("102.00");

    // Wait for the background sync to pull the seeded invoices into the shift
    // before printing, otherwise the slip can be generated with zero sales.
    await expect(page.getByText("Shift sales").locator("..")).toContainText("ZMW 20.00", { timeout: 30_000 });

    // Replace the desktop print bridge so the slip HTML is captured instead of
    // opening a printer dialog. The button reads window.pos at click time.
    await page.evaluate(() => {
      (window as unknown as { __zhtml: string | null }).__zhtml = null;
      (window as unknown as { pos: unknown }).pos = {
        isDesktop: true,
        platform: "win32",
        printHtml: async (html: string) => {
          (window as unknown as { __zhtml: string | null }).__zhtml = html;
          return { ok: true };
        },
      };
    });

    await page.getByRole("button", { name: "Print Z-report", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/Z-report sent to printer/i)).toBeVisible({ timeout: 20_000 });

    const html = await page.evaluate(() => (window as unknown as { __zhtml: string | null }).__zhtml ?? "");
    expect(html).toContain("Z REPORT");
    expect(html).toContain(DAY);
    // Gross sales exclude the refund: 10 + 10 = 20.
    expect(html).toContain("Gross sales");
    expect(html).toContain("ZMW 20.00");
    // Cash in the drawer: 10 cash sale - 5 cash refund = 5.
    expect(html).toContain("Cash sales");
    expect(html).toContain("ZMW 5.00");
    // 100 float + 5 cash - 3 pay out = 102 expected, counted 102, balanced.
    expect(html).toContain("Expected cash");
    expect(html).toContain("ZMW 102.00");
    expect(html).toContain("BALANCED");
  });
});

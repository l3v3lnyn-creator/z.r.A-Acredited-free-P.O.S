import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Shift reconciliation.
 *
 * The cashier counts the drawer at the end of a shift. Expected cash is the
 * opening float plus cash sales (refunds reduce it), pay-ins, minus pay-outs
 * and expenses. The difference is the over/short, and closing the shift keeps
 * a record that works offline and uploads later.
 *
 * The tests own their dates and rows so sales from the rest of the suite cannot
 * move the expected figure.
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

const DAY_A = "2031-05-05";
const DAY_B = "2031-05-06";
const DAY_C = "2031-05-07";
const DAY_D = "2031-05-08";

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

async function openShiftReport(page: Page, day: string): Promise<void> {
  await page.getByRole("button", { name: "Shift Report", exact: true }).click();
  await page.locator('input[type="date"]').fill(day);
}

test.beforeAll(async () => {
  await managementQuery(`
    delete from public.zra_invoices where localid like 'e2e-shift-%';
    delete from public.cash_transactions where description like 'e2e-shift-%';
  `);
});

test.afterAll(async () => {
  await managementQuery(`
    delete from public.zra_invoices where localid like 'e2e-shift-%';
    delete from public.cash_transactions where description like 'e2e-shift-%';
    do $$
    begin
      if to_regclass('public.shift_closures') is not null then
        delete from public.shift_closures
        where shift_date in ('${DAY_A}', '${DAY_B}', '${DAY_C}', '${DAY_D}');
      end if;
    end $$;
  `);
});

test.describe("shift reconciliation", () => {
  test("expected cash follows float, cash sales, refunds and pay-outs", async ({ page }) => {
    await managementQuery(`
      insert into public.zra_invoices
        (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
      values
        ('${STORE_ID}', 'e2e-shift-cash', '', 'E2E Run', '[]'::jsonb, 10.00,
         '[{"method":"cash","amount":10.00}]'::jsonb, false, '${DAY_A}T09:00:00Z'),
        ('${STORE_ID}', 'e2e-shift-card', '', 'E2E Run', '[]'::jsonb, 10.00,
         '[{"method":"card","amount":10.00}]'::jsonb, false, '${DAY_A}T09:05:00Z'),
        ('${STORE_ID}', 'e2e-shift-refund', '', 'E2E Run', '[]'::jsonb, 5.00,
         '[{"method":"cash","amount":5.00}]'::jsonb, true, '${DAY_A}T09:10:00Z');
      insert into public.cash_transactions
        (store_id, type, amount, category, description, created_at)
      values
        ('${STORE_ID}', 'pay_out', 3.00, 'float', 'e2e-shift-payout', '${DAY_A}T09:15:00Z');
    `);

    await signIn(page, "Management");
    await openShiftReport(page, DAY_A);
    await page.getByLabel("Opening float").fill("100.00");
    await page.getByLabel("Counted cash").fill("102.00");

    // 100 float + (10 cash - 5 refund) - 3 pay out = 102.
    await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 102.00");
    await expect(page.getByText("Variance").locator("..")).toContainText("ZMW 0.00");
    await expect(page.getByText("Balanced", { exact: true })).toBeVisible();

    await page.getByLabel("Counted cash").fill("97.00");
    await expect(page.getByText("Variance").locator("..")).toContainText("ZMW -5.00");
    await expect(page.getByText("Short", { exact: true })).toBeVisible();
  });

  test("closing a shift records the variance and survives a reload", async ({ page }) => {
    await managementQuery(`
      insert into public.zra_invoices
        (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
      values
        ('${STORE_ID}', 'e2e-shift-day-b', '', 'E2E Run', '[]'::jsonb, 10.00,
         '[{"method":"cash","amount":10.00}]'::jsonb, false, '${DAY_B}T09:00:00Z');
    `);

    await signIn(page, "Management");
    await openShiftReport(page, DAY_B);
    await page.getByLabel("Opening float").fill("100.00");
    await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 110.00");
    await page.getByLabel("Counted cash").fill("107.00");
    await page.getByRole("button", { name: "Close shift", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/shift closed/i)).toBeVisible();

    const history = page.getByRole("list", { name: "Closed shifts" });
    await expect(history.getByText("ZMW 107.00")).toBeVisible();
    await expect(history.getByText("ZMW -3.00")).toBeVisible();

    await page.reload();
    await page.locator('button[aria-label="Management"]').click();
    await openShiftReport(page, DAY_B);
    await expect(page.getByRole("list", { name: "Closed shifts" }).getByText("ZMW -3.00")).toBeVisible();
  });

  test("close needs a counted amount and closing twice keeps both records", async ({ page }) => {
    await signIn(page, "Management");
    await openShiftReport(page, DAY_C);

    const close = page.getByRole("button", { name: "Close shift", exact: true });
    await expect(close).toBeDisabled();
    await page.getByLabel("Counted cash").fill("-1");
    await expect(close).toBeDisabled();
    await page.getByLabel("Counted cash").fill("105.00");
    await expect(close).toBeEnabled();

    for (let i = 1; i <= 2; i++) {
      await close.click();
      await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
      await expect(page.getByRole("list", { name: "Closed shifts" }).getByRole("listitem")).toHaveCount(i);
    }
  });

  test("a shift closed offline uploads when the network returns", async ({ page }) => {
    await managementQuery(`
      insert into public.zra_invoices
        (store_id, localid, tpin, user_name, lines, tot_amt, payments, refund, created_at)
      values
        ('${STORE_ID}', 'e2e-shift-day-d', '', 'E2E Run', '[]'::jsonb, 10.00,
         '[{"method":"cash","amount":10.00}]'::jsonb, false, '${DAY_D}T09:00:00Z');
    `);

    await signIn(page, "Management");
    await openShiftReport(page, DAY_D);

    await page.route("**/rest/v1/**", (r) => r.abort());
    await page.route("**/auth/v1/**", (r) => r.abort());
    await page.getByLabel("Opening float").fill("100.00");
    await expect(page.getByText("Expected cash").locator("..")).toContainText("ZMW 110.00");
    await page.getByLabel("Counted cash").fill("105.00");
    await page.getByRole("button", { name: "Close shift", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm close", exact: true }).click();
    await expect(page.getByRole("list", { name: "Closed shifts" }).getByText("ZMW -5.00")).toBeVisible();

    await page.unroute("**/rest/v1/**");
    await page.unroute("**/auth/v1/**");
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select count(*)::int as n from public.shift_closures
             where shift_date = '${DAY_D}' and variance = -5.00;`,
          )) as Array<{ n: number }> | null;
          return rows?.[0]?.n ?? 0;
        },
        { timeout: 60_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBeGreaterThan(0);
  });
});

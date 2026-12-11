import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Offline Settings + cash movements.
 *
 * Table groups, kitchen displays, courses, modifier groups and payment methods
 * used to write straight to PostgREST, and the Pay In / Expense form inserted
 * cash_transactions directly, so all of them failed with
 * "TypeError: Failed to fetch" on a till with no network. They now cache in
 * Dexie and drain through list / cash_tx outbox ops.
 */

const EMAIL = process.env.E2E_EMAIL ?? "llmulengachola@gmail.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "Lusaka2026!";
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
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${pat}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      if (!res.ok) throw new Error(`Management query failed (${res.status}): ${await res.text()}`);
      return res.json();
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
  throw lastError;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label^="Account menu"]')).toBeVisible({ timeout: 45_000 });
}

test.describe("offline settings lists", () => {
  const groupName = `E2E Floor ${Date.now().toString().slice(-6)}`;
  const payInNote = `E2E float ${Date.now().toString().slice(-6)}`;

  test.beforeAll(async () => {
    // Nothing global: the test switches the workspace itself and restores it.
  });

  test.afterAll(async () => {
    await managementQuery(`
      delete from public.restaurant_table_groups where store_id = '${STORE_ID}' and name = '${groupName}';
      delete from public.cash_transactions where store_id = '${STORE_ID}' and description = '${payInNote}';
      update public.other_settings
         set business_mode = 'retail', updated_at = now()
       where store_id = '${STORE_ID}';
    `);
  });

  test("adds a table group with no network and syncs when back online", async ({ page, context }) => {
    await signIn(page);
    await page.locator('button[aria-label^="Account menu"]').click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();

    // Table groups only render in the restaurant workspace; switch if needed.
    const tableGroupsButton = page.getByRole("button", { name: "Table Groups / Floors", exact: true });
    if (!(await tableGroupsButton.isVisible().catch(() => false))) {
      await page.getByRole("button").filter({ hasText: "Table service & kitchen" }).first().click();
    }
    await expect(tableGroupsButton).toBeVisible({ timeout: 20_000 });
    await tableGroupsButton.click();
    const nameInput = page.getByLabel("Group name", { exact: true });
    await expect(nameInput).toBeVisible({ timeout: 20_000 });

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await nameInput.fill(groupName);
    await page.getByRole("button", { name: "Add group", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/table group added/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);
    await expect(page.getByText(groupName, { exact: true })).toBeVisible({ timeout: 20_000 });

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select id from public.restaurant_table_groups where store_id = '${STORE_ID}' and name = '${groupName}';`,
          )) as Array<{ id: string }> | null;
          return rows?.length ?? 0;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(1);

    // The environment switch itself must reach the server before the cleanup
    // resets it, otherwise a late push would put the store back in restaurant.
    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select business_mode from public.other_settings where store_id = '${STORE_ID}' limit 1;`,
          )) as Array<{ business_mode: string }> | null;
          return rows?.[0]?.business_mode ?? null;
        },
        { timeout: 60_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe("restaurant");
  });

  test("records a pay-in with no network and syncs when back online", async ({ page, context }) => {
    await signIn(page);
    await page.getByRole("button", { name: "Management", exact: true }).click();
    await page.getByRole("button", { name: "Pay In / Out", exact: true }).click();

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await page.getByRole("button", { name: "+ Pay In", exact: true }).click();
    await page.getByLabel("Amount", { exact: true }).fill("25");
    await page.getByLabel("Description", { exact: true }).fill(payInNote);
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/pay in recorded/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);
    await expect(page.getByText(payInNote, { exact: true })).toBeVisible({ timeout: 20_000 });

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    await expect
      .poll(
        async () => {
          const rows = (await managementQuery(
            `select amount::text as amount from public.cash_transactions where store_id = '${STORE_ID}' and description = '${payInNote}';`,
          )) as Array<{ amount: string }> | null;
          return rows?.[0] ? Number(rows[0].amount) : null;
        },
        { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
      )
      .toBe(25);
  });
});

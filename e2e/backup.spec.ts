import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * Local backup and restore.
 *
 * A shop PC can be the only copy of its data, so Settings → Backup downloads a
 * full JSON snapshot and can put it back. This test takes a backup, makes an
 * offline-only change, restores the snapshot, and checks the change is gone.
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

async function signIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label^="Account menu"]')).toBeVisible({ timeout: 45_000 });
}

async function openBackupSection(page: Page): Promise<void> {
  await page.locator('button[aria-label^="Account menu"]').click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Backup", exact: true }).click();
  await expect(page.getByRole("button", { name: "Download backup", exact: true })).toBeVisible();
}

test.describe("local backup and restore", () => {
  const plu = `E2E-BK-${Date.now()}`;
  const name = `E2E Backup Product ${plu.slice(-6)}`;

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

  test("downloads a snapshot and restores it over later local changes", async ({ page, context }) => {
    await signIn(page);
    await openBackupSection(page);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download backup", exact: true }).click();
    const download = await downloadPromise;
    const filePath = await download.path();
    expect(filePath).toBeTruthy();

    const backup = JSON.parse(fs.readFileSync(filePath!, "utf8"));
    expect(backup.format).toBe("lusaka-pos-backup");
    expect(backup.version).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(backup.tables.invoices)).toBe(true);
    expect(Array.isArray(backup.tables.products)).toBe(true);

    // ── Make a change that only exists on this till ────────────────────────
    // Open the screen while online (it is code-split), then go offline so the
    // new product never reaches the server before the restore.
    await page.getByRole("button", { name: "Products", exact: true }).click();
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await page.getByLabel("Product name").fill(name);
    await page.getByLabel("Product PLU").fill(plu);
    await page.getByLabel("Product price").fill("9.99");
    await page.getByLabel("Product stock").fill("1");
    await context.setOffline(true);
    await page.getByRole("button", { name: "Create product", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/product created/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // ── Restore the snapshot, then let the page reload ─────────────────────
    await openBackupSection(page);
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Restore from backup", exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(filePath!);

    const dialog = page.getByRole("dialog").filter({ hasText: "Restore backup" });
    await expect(dialog).toBeVisible({ timeout: 20_000 });

    // The restore itself is local, so bring the network back before the app
    // reloads itself (a reload while offline would fail to load the shell).
    const reloadPromise = page.waitForEvent("load", { timeout: 60_000 });
    await dialog.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/backup restored/i)).toBeVisible({ timeout: 30_000 });
    await context.setOffline(false);
    await reloadPromise;
    await expect(page.locator('button[aria-label^="Account menu"]')).toBeVisible({ timeout: 45_000 });

    // The offline-only product must be gone after the restore.
    await page.getByRole("button", { name: "Products", exact: true }).click();
    await expect(page.locator("table")).toBeVisible({ timeout: 45_000 });
    await page.getByPlaceholder(/search/i).first().fill(plu);
    await expect(page.getByText(name, { exact: true })).toHaveCount(0, { timeout: 20_000 });
  });
});

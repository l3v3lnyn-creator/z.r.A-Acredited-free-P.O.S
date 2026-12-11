import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * WnO-style role permissions.
 *
 * The role editor used to be a static map compiled into the app, so a store
 * could not change what a cashier or viewer may do. It now stores one bitmask
 * per (store, role, function) in Dexie and queues a `role_permission` op, so an
 * admin can change access on a till with no network.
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

// Function 2007 is Dashboard; bit 1 is "View dashboard".
const DASHBOARD_FUNCTION = 2007;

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

async function signIn(page: Page, email = EMAIL, password = PASSWORD): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('button[aria-label^="Account menu"]')).toBeVisible({ timeout: 45_000 });
}

async function serverViewerMask(): Promise<number | null> {
  const rows = (await managementQuery(
    `select function_value from public.role_permissions
      where store_id = '${STORE_ID}' and role = 'viewer' and function_id = ${DASHBOARD_FUNCTION};`,
  )) as Array<{ function_value: number }> | null;
  return rows?.[0] ? Number(rows[0].function_value) : null;
}

const VIEWER_EMAIL = "e2e.viewer@lusaka.test";
const VIEWER_PASSWORD = "E2eViewer2026!";

let viewerId: string | null = null;

test.describe("role permissions", () => {
  test.beforeAll(async () => {
    const existing = (await managementQuery(
      `select id from auth.users where email = '${VIEWER_EMAIL}' limit 1;`,
    )) as Array<{ id: string }> | null;
    viewerId = existing?.[0]?.id ?? null;

    if (!viewerId) {
      const created = (await managementQuery(`
        with new_user as (
          insert into auth.users (
            instance_id, id, aud, role, email, encrypted_password,
            email_confirmed_at, created_at, updated_at,
            raw_app_meta_data, raw_user_meta_data,
            confirmation_token, recovery_token, email_change_token_new, email_change
          ) values (
            '00000000-0000-0000-0000-000000000000', gen_random_uuid(),
            'authenticated', 'authenticated', '${VIEWER_EMAIL}',
            crypt('${VIEWER_PASSWORD}', gen_salt('bf')),
            now(), now(), now(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            '{"full_name":"E2E Viewer"}'::jsonb,
            '', '', '', ''
          )
          returning id
        )
        insert into auth.identities (
          id, user_id, provider_id, identity_data, provider,
          last_sign_in_at, created_at, updated_at
        )
        select gen_random_uuid(), id, id::text,
               jsonb_build_object('sub', id::text, 'email', '${VIEWER_EMAIL}'),
               'email', now(), now(), now()
        from new_user
        returning user_id;
      `)) as Array<{ user_id: string }> | null;
      viewerId = created?.[0]?.user_id ?? null;
    }

    if (!viewerId) throw new Error("could not create e2e viewer");

    await managementQuery(`
      insert into public.user_profiles (id, email, full_name, role, is_active, active_store_id)
      values ('${viewerId}', '${VIEWER_EMAIL}', 'E2E Viewer', 'viewer', true, '${STORE_ID}')
      on conflict (id) do update set
        email = excluded.email,
        role = 'viewer',
        is_active = true,
        active_store_id = '${STORE_ID}',
        updated_at = now();

      insert into public.store_members (store_id, user_id, role, is_active)
      values ('${STORE_ID}', '${viewerId}', 'viewer', true)
      on conflict (store_id, user_id) do update set
        role = 'viewer', is_active = true, updated_at = now();
    `);
  });

  test.afterAll(async () => {
    // The store starts with no viewer rows, which means the built-in defaults.
    await managementQuery(
      `delete from public.role_permissions where store_id = '${STORE_ID}' and role = 'viewer';`,
    );
    if (viewerId) {
      await managementQuery(`
        delete from public.store_members where user_id = '${viewerId}';
        delete from public.user_profiles where id = '${viewerId}';
        delete from auth.identities where user_id = '${viewerId}';
        delete from auth.users where id = '${viewerId}';
      `);
    }
  });

  test("edits viewer access offline and syncs when back online", async ({ page, context }) => {
    // Hold the online refresh in flight so an edit made while it loads is not
    // silently overwritten when it lands.
    await page.route("**/rest/v1/role_permissions*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });

    await signIn(page);

    await page.getByRole("button", { name: "Users", exact: true }).click();
    await expect(page.getByRole("button", { name: "Role permissions", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Role permissions", exact: true }).click();

    // Use the viewer role so the test never disturbs cashier flows.
    await page.getByRole("button", { name: "Viewer", exact: true }).click();
    const dashboardView = page.getByLabel("View dashboard", { exact: true });
    const dashboardProfit = page.getByLabel("View profit", { exact: true });
    await expect(dashboardView).toBeChecked();
    await expect(dashboardProfit).not.toBeChecked();

    // ── Network off ────────────────────────────────────────────────────────
    await context.setOffline(true);
    await dashboardView.uncheck();
    await dashboardProfit.check();
    await page.getByRole("button", { name: "Save permissions", exact: true }).click();

    await expect(page.locator(".toast-stack").getByText(/viewer permissions saved/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);

    // The offline edit must survive a close/reopen of the editor. Wait for the
    // newly enabled bit first: a positive assertion proves the draft has loaded,
    // so the negative assertion below cannot pass on the initial empty draft.
    await page.getByRole("button", { name: "Role permissions", exact: true }).click();
    await page.getByRole("button", { name: "Viewer", exact: true }).click();
    await expect(page.getByLabel("View profit", { exact: true })).toBeChecked();
    await expect(page.getByLabel("View dashboard", { exact: true })).not.toBeChecked();

    // ── Network back on ────────────────────────────────────────────────────
    await context.setOffline(false);

    // Only the profit bit remains set (2).
    await expect
      .poll(serverViewerMask, { timeout: 90_000, intervals: [2_000, 3_000, 5_000] })
      .toBe(2);

    // Restore the default so a later run starts from a clean slate.
    await page.getByLabel("View dashboard", { exact: true }).check();
    await page.getByLabel("View profit", { exact: true }).uncheck();
    await page.getByRole("button", { name: "Save permissions", exact: true }).click();
    await expect(page.locator(".toast-stack").getByText(/viewer permissions saved/i)).toBeVisible({ timeout: 20_000 });

    await expect
      .poll(serverViewerMask, { timeout: 90_000, intervals: [2_000, 3_000, 5_000] })
      .toBe(1);
  });

  test("a role with no screens cannot fall through to the register, even offline", async ({ browser }) => {
    // Turn off the viewer's only screen (Dashboard).
    await managementQuery(`
      insert into public.role_permissions (id, store_id, role, function_id, function_value, created_at, updated_at)
      values (gen_random_uuid(), '${STORE_ID}', 'viewer', ${DASHBOARD_FUNCTION}, 0, now(), now())
      on conflict (store_id, role, function_id) do update set
        function_value = 0, updated_at = now();
    `);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signIn(page, VIEWER_EMAIL, VIEWER_PASSWORD);

    // The online pull applies the rule, so the viewer has no screens left.
    await expect(page.getByText(/no access/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Register", exact: true })).toHaveCount(0);

    // The same rule must hold from the local cache when the backend is
    // unreachable. The dev server still serves the shell, like Electron does.
    await context.route("**/rest/v1/**", (route) => route.abort());
    await context.route("**/auth/v1/**", (route) => route.abort());
    await page.reload();
    await expect(page.getByText(/no access/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Register", exact: true })).toHaveCount(0);

    await context.close();
  });
});

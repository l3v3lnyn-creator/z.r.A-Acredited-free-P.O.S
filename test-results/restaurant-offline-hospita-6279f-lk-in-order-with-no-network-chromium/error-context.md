# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: restaurant-offline.spec.ts >> hospitality offline flow >> take, send and settle a walk-in order with no network
- Location: e2e\restaurant-offline.spec.ts:94:3

# Error details

```
Error: expect(received).toBeGreaterThan(expected)

Matcher error: received value must be a number or bigint

Received has type:  string
Received has value: "95"
```

# Test source

```ts
  62  |       `select business_mode from public.other_settings where store_id = '${STORE_ID}' limit 1;`,
  63  |     )) as Array<{ business_mode: string | null }> | null;
  64  |     originalMode = rows?.[0]?.business_mode ?? null;
  65  |     await managementQuery(
  66  |       `update public.other_settings set business_mode = 'hospitality' where store_id = '${STORE_ID}';`,
  67  |     );
  68  |   });
  69  | 
  70  |   test.afterAll(async () => {
  71  |     if (createdOrderNumbers.length > 0) {
  72  |       const list = createdOrderNumbers.map((n) => `'${n.replace(/'/g, "''")}'`).join(",");
  73  |       await managementQuery(`
  74  |         delete from public.sale_payments where invoice_id in (
  75  |           select invoice_id from public.restaurant_orders where order_number in (${list}) and invoice_id is not null
  76  |         );
  77  |         delete from public.zra_invoices where id in (
  78  |           select invoice_id from public.restaurant_orders where order_number in (${list}) and invoice_id is not null
  79  |         );
  80  |         delete from public.restaurant_order_items where order_id in (
  81  |           select id from public.restaurant_orders where order_number in (${list})
  82  |         );
  83  |         delete from public.restaurant_orders where order_number in (${list});
  84  |       `);
  85  |     }
  86  | 
  87  |     if (originalMode) {
  88  |       await managementQuery(
  89  |         `update public.other_settings set business_mode = '${originalMode.replace(/'/g, "''")}' where store_id = '${STORE_ID}';`,
  90  |       );
  91  |     }
  92  |   });
  93  | 
  94  |   test("take, send and settle a walk-in order with no network", async ({ page, context }) => {
  95  |     await signIn(page);
  96  | 
  97  |     // Warm the lazy-loaded Kitchen chunk while the dev server is still
  98  |     // reachable; in the packaged app every chunk is local.
  99  |     await page.getByRole("button", { name: "Kitchen", exact: true }).click();
  100 |     await expect(page.getByRole("button", { name: "Front Desk", exact: true })).toBeVisible();
  101 |     await page.getByRole("button", { name: "Front Desk", exact: true }).click();
  102 | 
  103 |     // Let the first pull finish so the menu is in Dexie before we cut the link.
  104 |     await page.getByRole("button", { name: "Walk-in", exact: true }).click();
  105 |     const firstItem = page.locator('button[aria-label^="Add "][aria-label$=" to order"]').first();
  106 |     await expect(firstItem).toBeVisible({ timeout: 45_000 });
  107 |     const itemLabel = (await firstItem.getAttribute("aria-label")) ?? "Add item to order";
  108 |     const itemName = itemLabel.replace(/^Add /, "").replace(/ to order$/, "");
  109 | 
  110 |     // ── Network off ────────────────────────────────────────────────────────
  111 |     await context.setOffline(true);
  112 | 
  113 |     await firstItem.click();
  114 |     await page.getByRole("button", { name: "Send order to kitchen" }).click();
  115 |     await expect(page.locator(".toast-stack").getByText(/sent to kitchen/i)).toBeVisible();
  116 | 
  117 |     // The kitchen display reads Dexie, so the view must render while offline.
  118 |     await page.getByRole("button", { name: "Kitchen", exact: true }).click();
  119 |     await expect(page.getByRole("button", { name: "Front Desk", exact: true })).toBeVisible();
  120 | 
  121 |     // Re-open the newest walk-in ticket from the floor and settle it offline.
  122 |     await page.getByRole("button", { name: "Front Desk", exact: true }).click();
  123 |     const walkInCard = page.locator('button[aria-label^="Open Walk-in order"]').last();
  124 |     await expect(walkInCard).toBeVisible({ timeout: 20_000 });
  125 |     const cardLabel = (await walkInCard.getAttribute("aria-label")) ?? "";
  126 |     const orderNumber = /ORD-\d{8}-\d{3}/.exec(cardLabel)?.[0] ?? "";
  127 |     expect(orderNumber, `order number on the floor card: ${cardLabel}`).toMatch(/^ORD-/);
  128 |     createdOrderNumbers.push(orderNumber);
  129 |     await walkInCard.click();
  130 |     await page.getByRole("button", { name: /^Charge / }).first().click();
  131 |     await expect(page.getByRole("heading", { name: "Settle Order" })).toBeVisible();
  132 |     await page.getByRole("button", { name: /Confirm & fiscalise/ }).click();
  133 | 
  134 |     const settledToast = page.locator(".toast-stack").getByText(/settled on this device/i);
  135 |     await expect(settledToast).toBeVisible({ timeout: 30_000 });
  136 |     const toastText = (await settledToast.textContent()) ?? "";
  137 |     expect(toastText).toContain(orderNumber);
  138 | 
  139 |     // No network error may surface while working offline.
  140 |     await expect(page.locator(".toast-stack").getByText(/failed to fetch/i)).toHaveCount(0);
  141 | 
  142 |     // ── Network back on ────────────────────────────────────────────────────
  143 |     await context.setOffline(false);
  144 | 
  145 |     // The online event wakes the sync engine; poll the server for the result.
  146 |     await expect
  147 |       .poll(
  148 |         async () => {
  149 |           const rows = (await managementQuery(
  150 |             `select status, invoice_id, total, table_number from public.restaurant_orders where order_number = '${orderNumber}' limit 1;`,
  151 |           )) as Array<{ status: string; invoice_id: string | null; total: number; table_number: string }> | null;
  152 |           return rows?.[0] ?? null;
  153 |         },
  154 |         { timeout: 90_000, intervals: [2_000, 3_000, 5_000] },
  155 |       )
  156 |       .toMatchObject({ status: "paid", table_number: "Takeaway" });
  157 | 
  158 |     const row = ((await managementQuery(
  159 |       `select status, invoice_id, total from public.restaurant_orders where order_number = '${orderNumber}' limit 1;`,
  160 |     )) as Array<{ status: string; invoice_id: string | null; total: number }>)[0];
  161 |     expect(row.invoice_id).toBeTruthy();
> 162 |     expect(row.total).toBeGreaterThan(0);
      |                       ^ Error: expect(received).toBeGreaterThan(expected)
  163 | 
  164 |     const invoice = (await managementQuery(
  165 |       `select id, sale_status, tot_amt from public.zra_invoices where id = '${row.invoice_id}' limit 1;`,
  166 |     )) as Array<{ id: string; sale_status: string; tot_amt: number }>;
  167 |     expect(invoice[0]?.sale_status).toBe("not_required");
  168 |     expect(Number(invoice[0]?.tot_amt)).toBeCloseTo(row.total, 2);
  169 | 
  170 |     const items = (await managementQuery(
  171 |       `select product_name, quantity, status from public.restaurant_order_items where order_id = (
  172 |         select id from public.restaurant_orders where order_number = '${orderNumber}' limit 1
  173 |       );`,
  174 |     )) as Array<{ product_name: string; quantity: number; status: string }>;
  175 |     expect(items.length).toBeGreaterThan(0);
  176 |     expect(items[0].product_name).toBe(itemName);
  177 |     expect(items.every((i) => i.status === "served")).toBe(true);
  178 |   });
  179 | });
  180 | 
```
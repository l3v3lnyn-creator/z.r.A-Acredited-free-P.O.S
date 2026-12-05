import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";

/**
 * Temporary dark-mode contrast sweep.
 *
 * Signs in with dark appearance forced, walks the main screens, and reports
 * every visible text node whose colour sits too close to the surface behind
 * it. Handy for catching the "some labels are invisible" class of bug that a
 * screenshot alone can miss.
 */

const EMAIL = process.env.E2E_EMAIL ?? "llmulengachola@gmail.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "Lusaka2026!";

const OUT_DIR = "C:\\\\Users\\\\CHOLAR\\\\AppData\\\\Local\\\\Temp\\\\opencode\\\\dark";

interface Finding {
  page: string;
  text: string;
  tag: string;
  cls: string;
  color: string;
  bg: string;
  ratio: number;
}

async function audit(page: Page, pageName: string): Promise<Finding[]> {
  return page.evaluate((name: string) => {
    const parse = (value: string): [number, number, number, number] => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const parts = m[1].split(/[,/\s]+/).filter(Boolean).map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };

    const lum = ([r, g, b]: [number, number, number, number]) => {
      const f = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };

    const contrast = (a: number[], b: number[]) => {
      const l1 = lum(a as [number, number, number, number]);
      const l2 = lum(b as [number, number, number, number]);
      const hi = Math.max(l1, l2);
      const lo = Math.min(l1, l2);
      return (hi + 0.05) / (lo + 0.05);
    };

    const effectiveBackground = (el: Element): [number, number, number, number] => {
      let node: Element | null = el;
      while (node) {
        const style = getComputedStyle(node);
        const bg = parse(style.backgroundColor);
        if (bg[3] > 0.5) return bg;
        node = node.parentElement;
      }
      const body = parse(getComputedStyle(document.body).backgroundColor);
      return body[3] > 0 ? body : [15, 14, 12, 1];
    };

    const findings: Array<{
      page: string;
      text: string;
      tag: string;
      cls: string;
      color: string;
      bg: string;
      ratio: number;
    }> = [];

    const all = Array.from(document.querySelectorAll("body *"));
    for (const el of all) {
      const hasText = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim().length > 1,
      );
      if (!hasText) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;

      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (Number(style.opacity) < 0.15) continue;
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;

      const fg = parse(style.color);
      if (fg[3] < 0.2) continue;

      const bg = effectiveBackground(el);
      const ratio = contrast(fg, bg);
      if (ratio >= 2.6) continue;

      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 70);
      if (!text) continue;

      findings.push({
        page: name,
        text,
        tag: el.tagName.toLowerCase(),
        cls: typeof el.className === "string" ? el.className.slice(0, 120) : "",
        color: style.color,
        bg: `rgba(${bg[0]}, ${bg[1]}, ${bg[2]}, ${bg[3]})`,
        ratio: Math.round(ratio * 100) / 100,
      });
    }
    return findings;
  }, pageName);
}

test("dark mode contrast sweep", async ({ page }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  await page.addInitScript(() => {
    window.localStorage.setItem("pos.appearance", "dark");
  });

  await page.goto("/");
  await page.locator('input[type="email"]').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator('button[aria-label^="Account menu"]').waitFor({ timeout: 45_000 });

  const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  console.log("dark class applied:", isDark);

  const findings: Finding[] = [];

  for (const name of ["Dashboard", "Products", "Inventory", "Sales", "Management", "Compliance", "Register"]) {
    const tab = page.getByRole("button", { name, exact: true }).first();
    if (!(await tab.isVisible().catch(() => false))) continue;
    await tab.click();
    await page.waitForTimeout(1_800);
    await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`) });
    findings.push(...(await audit(page, name)));
  }

  await page.locator('button[aria-label^="Account menu"]').click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.waitForTimeout(2_000);
  await page.screenshot({ path: path.join(OUT_DIR, "Settings.png") });
  findings.push(...(await audit(page, "Settings")));

  for (const section of ["Printer", "Company", "Other"]) {
    const card = page.getByRole("button", { name: section, exact: true }).first();
    if (!(await card.isVisible().catch(() => false))) continue;
    await card.click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, `Settings-${section}.png`) });
    findings.push(...(await audit(page, `Settings/${section}`)));
  }

  const productsTab = page.getByRole("button", { name: "Products", exact: true }).first();
  await productsTab.click();
  await page.waitForTimeout(800);
  const newProduct = page.getByRole("button", { name: /new/i }).first();
  if (await newProduct.isVisible().catch(() => false)) {
    await newProduct.click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, "ProductModal.png") });
    findings.push(...(await audit(page, "Product modal")));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  }

  const managementTab = page.getByRole("button", { name: "Management", exact: true }).first();
  await managementTab.click();
  await page.waitForTimeout(800);
  const payInOut = page.getByRole("button", { name: "Pay In / Out", exact: true }).first();
  if (await payInOut.isVisible().catch(() => false)) {
    await payInOut.click();
    await page.waitForTimeout(600);
    const addPayIn = page.getByRole("button", { name: "+ Pay In", exact: true }).first();
    if (await addPayIn.isVisible().catch(() => false)) {
      await addPayIn.click();
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(OUT_DIR, "CashModal.png") });
      findings.push(...(await audit(page, "Cash modal")));
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
    }
  }

  await page.locator('button[aria-label^="Account menu"]').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT_DIR, "AccountMenu.png") });
  findings.push(...(await audit(page, "Account menu")));
  await page.keyboard.press("Escape");

  fs.writeFileSync(path.join(OUT_DIR, "audit.json"), JSON.stringify(findings, null, 2));
  console.log(`contrast findings: ${findings.length}`);
  for (const f of findings.slice(0, 40)) {
    console.log(`${f.page} | ${f.ratio} | ${f.color} on ${f.bg} | ${f.tag}.${f.cls} | ${f.text}`);
  }

  // Every visible label should clear a readable ratio on the dark surfaces.
  expect(
    findings,
    `Low-contrast text in dark mode:\n${JSON.stringify(findings.slice(0, 12), null, 2)}`,
  ).toEqual([]);
});

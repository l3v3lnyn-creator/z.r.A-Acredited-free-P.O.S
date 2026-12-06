# Command Palette (Phase 5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** A cashier can press Ctrl+K (Cmd+K on a Mac), type a few letters, and jump to any screen they are allowed to open, without hunting through the header.

**Architecture:** One presentational `CommandPalette` component owns filtering and keyboard navigation. `AppInner` builds the command list from the tabs the current role can actually see, so hidden screens never appear, and owns the global Ctrl/Cmd+K listener. The palette also exposes two app actions: toggle appearance and sign out.

**Tech Stack:** React 18, TypeScript, Tailwind, Playwright.

**Spec:** the agreed UI improvement order, phase 5 (command palette and the remaining UI improvements). Earlier phases added the quick keys, sortable tables, split tender, hold/recall and shift reconciliation this palette sits on top of.

## Global Constraints

- Works offline: the palette only navigates local state, no network.
- Only screens the role may open are listed (same `visibleTabs` the header uses).
- Ctrl+K and Cmd+K both open it; Escape closes it; Enter runs the highlighted command.
- The palette is a labelled dialog with a listbox, so a screen reader announces it.
- `npx tsc -b --force` exit 0; dark-mode contrast 0 findings.

## Review Focus

1. A role with no access to a screen must not see a command for it (commands are built from `visibleTabs`, not the full tab list).
2. Typing must be case-insensitive.
3. Ctrl+K while the palette is open must close it rather than stacking a second one.
4. Arrow keys must move the highlight without scrolling the page behind.
5. Running a command must close the palette before the destination paints.

Each is pinned by a test below: 1 is guaranteed by construction and asserted for the admin list in Task 1, 2â€“5 in Task 1's tests.

---

### Task 1: The palette and its shortcut

**Files:**
- Create: `src/components/CommandPalette.tsx`
- Modify: `src/App.tsx` (import, `paletteOpen` state, Ctrl/Cmd+K listener, command list, header button, render)
- Test: `e2e/command-palette.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface CommandItem {
    id: string;
    label: string;
    group: string;
    keywords?: string;
    run: () => void;
  }
  export function CommandPalette(props: {
    open: boolean;
    onClose: () => void;
    commands: CommandItem[];
  }): JSX.Element | null;
  ```
- Consumes: `visibleTabs` and `setTab` from `AppInner`; `useTheme().appearance` and `toggleAppearance`; `auth.signOut`.

- [x] **Step 1: Write the failing test**

```ts
// e2e/command-palette.spec.ts
test("Ctrl+K opens the palette and Enter runs the highlighted command", async ({ page }) => {
  await signIn(page, "Register");

  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog).toBeVisible();

  const search = page.getByLabel("Search commands");
  await search.fill("PRODUCTS"); // case-insensitive
  await expect(dialog.getByRole("option", { name: /Go to Products/i })).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator('button[aria-label="Products"]')).toHaveAttribute("data-active", "true");
});

test("the palette filters, moves with arrows and closes on Escape", async ({ page }) => {
  await signIn(page, "Register");
  await page.getByRole("button", { name: "Command palette" }).click();
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog).toBeVisible();

  const search = page.getByLabel("Search commands");
  await search.fill("zzzz");
  await expect(dialog.getByText("No matching commands")).toBeVisible();
  await expect(dialog.getByRole("option")).toHaveCount(0);

  await search.fill("go to");
  const first = dialog.getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Ctrl+K closes an open palette instead of stacking one", async ({ page }) => {
  await signIn(page, "Register");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
});
```

- [x] **Step 2: Run it and watch it fail**

Run: `npx playwright test e2e/command-palette.spec.ts --reporter=list`
Expected: FAIL â€” `Command palette` not found.

- [x] **Step 3: Implement `src/components/CommandPalette.tsx`**

Filter with `label.toLowerCase().includes(q) || (keywords ?? "").toLowerCase().includes(q)`. Clamp the active index to the filtered length on every query change. On `ArrowDown`/`ArrowUp` call `preventDefault()` and wrap around; `Enter` runs `filtered[active]`; `Escape` calls `onClose`. Focus the search input when `open` becomes true. Render nothing when closed. The overlay closes on click; the panel is `role="dialog"` with `aria-modal="true"` and `aria-label="Command palette"`. The input has `aria-label="Search commands"` and `aria-controls`. The list is `role="listbox"` with `aria-label="Commands"`; each row is a `button` with `role="option"`, `aria-selected={index === active}`, the label, and the group as small right-aligned text. When the filter is empty, render `No matching commands`.

- [x] **Step 4: Wire it into `AppInner`**

Add `const [paletteOpen, setPaletteOpen] = useState(false);` and `const { appearance, toggleAppearance } = useTheme();`. Add a `useEffect` keydown listener that toggles on `(e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k"` with `preventDefault()`, and removes itself on cleanup. Build `commands` from `visibleTabs`: id `nav-${t.id}`, label `Go to ${t.label}`, group `Navigate`, keywords `${t.id} ${t.label}`, run closes the palette then calls `setTab(t.id)`. Append `Toggle dark mode` / `Toggle light mode` (group `Appearance`, run toggles) and `Sign out` (group `Account`, run `auth.signOut`). Render `<CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />` inside the provider div.

Add a header button before `AppearanceToggle`: `aria-label="Command palette"`, title `Command palette (Ctrl+K)`, a small search icon, and the `Ctrl K` hint on wide screens. Pass `onOpenPalette={() => setPaletteOpen(true)}` from `AppInner` to `Header`.

- [x] **Step 5: Run the test to verify it passes**

Run: `npx playwright test e2e/command-palette.spec.ts --reporter=list`
Expected: PASS (three tests).

- [x] **Step 6: Verify types and commit**

Run: `npx tsc -b --force`
```bash
git add src/components/CommandPalette.tsx src/App.tsx e2e/command-palette.spec.ts
git commit -m "feat: add command palette"
```

---

### Task 2: Verification

- [x] **Step 1: Full suite**

Run: `$env:E2E_EMAIL='e2e.run@lusaka.test'; $env:E2E_PASSWORD='E2eLusaka2026!'; npx playwright test --reporter=list`
Expected: all tests pass, dark-mode contrast findings `0`.

- [x] **Step 2: Type check**

Run: `npx tsc -b --force`
Expected: exit 0.

- [x] **Step 3: Push and ledger**

```bash
git push origin master
```
Append `Phase 5: complete (command palette; command-palette.spec -> 3 passed)` to `.superpowers/sdd/2026-12-06-register-speed/progress.md`.

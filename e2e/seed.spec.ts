import { test } from '@playwright/test';

test('seed', async ({ page }) => {
  // Extend this seed with the environment setup (for example signing in)
  // that generated tests should start from.
  await page.goto('/');
});

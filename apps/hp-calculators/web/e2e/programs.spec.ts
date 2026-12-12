import { expect, test, type Page } from '@playwright/test';

async function type(page: Page, keys: string[]) {
  for (const k of keys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(60);
  }
}

test('12c: a program keyed from the keyboard runs in the page', async ({ page }) => {
  await page.goto('/hp12c');
  const calc = page.getByLabel(/calculator/);
  await expect(calc).toHaveAttribute('data-ready', 'true');
  await calc.focus();
  // f P/R, 2 ENTER 3 ×, f P/R, then R/S
  await type(page, ['f', '[', '2', 'Enter', '3', '*', 'f', '[']);
  await expect(page.getByTestId('ann-program')).toHaveText('');
  await page.keyboard.press('[');
  await expect(page.getByTestId('ann-program')).toHaveText(/^RUN \d\d$/);
  await expect(page.getByTestId('lcd')).toHaveAttribute('data-text', /^ ?6\.00/);
  await expect(page.getByTestId('ann-program')).toHaveText('');
});

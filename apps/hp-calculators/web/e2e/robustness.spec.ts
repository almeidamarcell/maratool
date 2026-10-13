import { expect, test } from '@playwright/test';

const calculator = (page: import('@playwright/test').Page) => page.getByLabel(/calculator\./);

test('the mobile menu never leaves an invisible modal behind after widening', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/hp12c');
  await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: 'Open main menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Main menu' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  // The page must still take input: focus the calculator and type.
  await calculator(page).click({ position: { x: 300, y: 60 } });
  await page.keyboard.press('7');
  await expect(page.getByTestId('lcd')).toHaveAttribute('data-text', /^ ?7\./);
});

test('the calculator starts when the browser blocks site storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  });
  await page.goto('/hp15c');
  await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
  await calculator(page).focus();
  await page.keyboard.press('4');
  await expect(page.getByTestId('lcd')).toHaveAttribute('data-text', /^ ?4/);
});

test('a successful load is reported as a success even when storage is full', async ({ page }) => {
  await page.goto('/hp12c');
  await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
  const text = await page.evaluate(() => {
    // A valid memory file: what the page itself saves, with X = 777.
    const t = localStorage.getItem('hp12c') ?? '';
    return t;
  });
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
  });
  const file = (text || '{"format": "hp-calculators/1", "model": "12c", "stack": {"x": 0, "y": 0}}').replace(/"x": [^,]+,/, '"x": 777,');
  await page.getByTestId('load-memory-input').setInputFiles({ name: 'm.txt', mimeType: 'text/plain', buffer: Buffer.from(file) });
  await expect(page.getByRole('status').or(page.getByRole('alert')).first()).toContainText(/loaded/i);
  // The notice bar keeps an empty alert region; no alert may carry text.
  const alerts = (await page.getByRole('alert').allInnerTexts()).filter((t) => t.trim());
  expect(alerts).toEqual([]);
});

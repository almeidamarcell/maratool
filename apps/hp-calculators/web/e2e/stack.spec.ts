import { expect, test, type Page } from '@playwright/test';
import { calculator, open, type } from './helpers';

const row = (page: Page, label: string) => page.getByTestId('stack-panel').locator(`[data-row="${label}"] span`).nth(1);
const isPhone = (name: string) => name === 'phone';

test('12c stack and financial registers after key sequences', async ({ page }, info) => {
  await open(page, '/hp12c');
  const toggle = page.getByRole('button', { name: /workstation panels/ });
  if (isPhone(info.project.name)) {
    await expect(page.getByTestId('stack-panel')).toBeHidden();
    await expect(toggle).toHaveText('Show workstation panels');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveText('Hide workstation panels');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await calculator(page).focus();
  } else {
    await expect(toggle).toBeHidden();
  }
  await expect(page.getByTestId('stack-panel')).toBeVisible();
  await type(page, ['2', 'Enter', '3', 'Enter', '4', 'Enter', '5']);
  for (const [label, value] of [['T', '2.00'], ['Z', '3.00'], ['Y', '4.00'], ['X', '5.00']]) {
    await expect(row(page, label)).toHaveText(value);
  }
  // 10 n, 5 i, 1000 CHS PV, 0 FV, then solve PMT
  await type(page, ['c', '1', '0', 'n', '5', 'i', '1', '0', '0', '0', 'h', 'p', '0', 'v', 'm']);
  await expect(row(page, 'n')).toHaveText('10.00');
  await expect(row(page, 'i')).toHaveText('5.00');
  await expect(row(page, 'PV')).toHaveText('-1,000.00');
  await expect(row(page, 'PMT')).toHaveText('129.504574965');
  await expect(row(page, 'X')).toHaveText('129.504574965');
  if (isPhone(info.project.name)) {
    await toggle.click();
    await expect(page.getByTestId('stack-panel')).toBeHidden();
  }
});

test('12c jump button on narrow screens scrolls the calculator into view', async ({ page }, info) => {
  await open(page, '/hp12c');
  const jump = page.getByRole('button', { name: 'Jump to calculator' });
  if (!isPhone(info.project.name)) return expect(jump).toBeHidden();
  // A short screen: the calculator starts mostly below the fold.
  await page.setViewportSize({ width: 390, height: 260 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(calculator(page)).not.toBeInViewport({ ratio: 0.9 });
  await jump.click();
  await expect(calculator(page)).toBeInViewport({ ratio: 0.9 });
});

test('15c stack panel only on wide screens', async ({ page }, info) => {
  await open(page, '/hp15c');
  if (isPhone(info.project.name)) return expect(page.getByTestId('stack-panel')).toBeHidden();
  await type(page, ['2', 'Enter', '3', 'Enter', '4', 'Enter', '5']);
  for (const [label, value] of [['T', '2.00'], ['Z', '3.00'], ['Y', '4.00'], ['X', '5.00']]) {
    await expect(row(page, label)).toHaveText(value);
  }
});

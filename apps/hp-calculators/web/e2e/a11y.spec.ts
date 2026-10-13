// keyboard_and_accessibility: every key is a named button, the calculator is
// reachable with Tab and shows where focus is, and typing only reaches it
// while it has focus.
import { expect, test, type Page } from '@playwright/test';
import { keyCell } from '../src/hitTest';
import { calculator } from './helpers';

const NAMES = {
  '12c': [
    'n', 'i', 'PV', 'PMT', 'FV', 'CHS', '7', '8', '9', '÷',
    'yˣ', '1/x', '%T', 'Δ%', '%', 'EEX', '4', '5', '6', '×',
    'R/S', 'SST', 'R↓', 'x↔y', 'CLx', 'ENTER', '1', '2', '3', '−',
    'ON', 'f', 'g', 'STO', 'RCL', '0', '.', 'Σ+', '+',
  ],
  '15c': [
    '√x', 'eˣ', '10ˣ', 'yˣ', '1/x', 'CHS', '7', '8', '9', '÷',
    'SST', 'GTO', 'SIN', 'COS', 'TAN', 'EEX', '4', '5', '6', '×',
    'R/S', 'GSB', 'R↓', 'x↔y', 'Backspace', 'ENTER', '1', '2', '3', '−',
    'ON', 'f', 'g', 'STO', 'RCL', '0', '.', 'Σ+', '+',
  ],
};

const lcd = (page: Page) => page.getByTestId('lcd');
const focusRing = (page: Page) =>
  page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!);
    return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2;
  });

async function fresh(page: Page, path: string) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto(path);
  await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
}

for (const model of ['12c', '15c'] as const) {
  test(`${model}: every key is a button with its name, in key order`, async ({ page }) => {
    await fresh(page, `/hp${model}`);
    const keys = calculator(page).getByRole('button');
    await expect(keys).toHaveCount(39);
    const names = await keys.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    expect(names).toEqual(NAMES[model]);
    await expect(calculator(page).getByRole('button', { name: 'ENTER', exact: true })).toBeVisible();
  });
}

test('Tab reaches the calculator, then its keys; arrows move between keys; Enter and Space press them', async ({ page }) => {
  await fresh(page, '/hp12c');
  let tabs = 0;
  while (!(await calculator(page).evaluate((e) => e === document.activeElement)) && tabs < 30) {
    await page.keyboard.press('Tab');
    tabs++;
  }
  expect(tabs).toBeLessThan(30);
  expect(await focusRing(page)).toBe(true);

  // Typing works while the calculator has focus.
  await page.keyboard.press('4');
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?4\.?/);

  // One more Tab: the first key. The other keys are reached with the arrows.
  await page.keyboard.press('Tab');
  const n = calculator(page).getByRole('button', { name: 'n', exact: true });
  await expect(n).toBeFocused();
  expect(await focusRing(page)).toBe(true);
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  const seven = calculator(page).getByRole('button', { name: '7', exact: true });
  await expect(seven).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?47\.?/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(calculator(page).getByRole('button', { name: 'ENTER', exact: true })).toBeFocused();
  await page.keyboard.press(' ');
  await page.waitForTimeout(60);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(calculator(page).getByRole('button', { name: '+', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?94\.00/);

  // Shift+Tab goes back to the calculator; the key keeps its place.
  await page.keyboard.press('Shift+Tab');
  await expect(calculator(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(calculator(page).getByRole('button', { name: '+', exact: true })).toBeFocused();
});

test('typing does nothing while the calculator does not have focus', async ({ page }) => {
  await fresh(page, '/hp15c');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('9');
  await page.waitForTimeout(150);
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?0\.00/);
  // Clicking the calculator activates the keyboard.
  await calculator(page).click({ position: { x: 300, y: 40 } });
  await page.keyboard.press('9');
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?9/);
});

test('a click or tap on a key presses it exactly once', async ({ page }, info) => {
  await fresh(page, '/hp12c');
  const box = (await calculator(page).boundingBox())!;
  const s = box.width / 600;
  const cell = keyCell(1)!;
  const [x, y] = [box.x + (cell.left + cell.width / 2) * s, box.y + (cell.top + cell.height / 2) * s];
  for (let i = 0; i < 2; i++) {
    if (info.project.name === 'phone') await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await page.waitForTimeout(60);
  }
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?11\.?\s*$/);
  if (info.project.name !== 'phone') await expect(calculator(page)).toBeFocused();
});

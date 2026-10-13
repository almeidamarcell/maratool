import { expect, test, type Page } from '@playwright/test';
import { keyCell } from '../src/hitTest';

// Clicks the center of a key on the faceplate, whatever its rendered size.
async function tap(page: Page, code: number) {
  const face = page.getByTestId('lcd').locator('..');
  const box = await face.boundingBox();
  const cell = keyCell(code);
  if (!box || !cell) throw new Error(`no key ${code}`);
  const s = box.width / 600;
  await page.mouse.click(box.x + (cell.left + cell.width / 2) * s, box.y + (cell.top + Math.min(cell.height, 50) / 2) * s);
  await page.waitForTimeout(60);
}

const lcd = (page: Page) => page.getByTestId('lcd');

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByLabel(/calculator/)).toHaveAttribute('data-ready', 'true');
}

// Types like a person: keys pressed within the 25 ms after a result are
// buffered (one slot), exactly as on the calculator.
async function type(page: Page, keys: string[]) {
  for (const k of keys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(60);
  }
}

for (const [model, expected] of [['12c', '15.00'], ['15c', '15.00']] as const) {
  test(`${model}: 12 ENTER 3 + on the faceplate, persists across reload`, async ({ page }) => {
    await open(page, `/hp${model}`);
    for (const k of [1, 2, 36, 3, 40]) await tap(page, k);
    await expect(lcd(page)).toHaveAttribute('data-text', new RegExp(`^ ?${expected.replace('.', '\\.')}`));
    await page.reload();
    await expect(page.getByLabel(/calculator/)).toHaveAttribute('data-ready', 'true');
    await expect(lcd(page)).toHaveAttribute('data-text', new RegExp(`^ ?${expected.replace('.', '\\.')}`));
  });

  test(`${model}: physical keyboard works once the calculator has focus`, async ({ page }) => {
    await open(page, `/hp${model}`);
    await page.getByLabel(/calculator/).focus();
    await type(page, ['7', 'Enter', '6', '*']);
    await expect(lcd(page)).toHaveAttribute('data-text', /^ ?42\.00/);
  });
}

test('no horizontal overflow on a phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  for (const path of ['/hp12c', '/hp15c']) {
    await page.goto(path);
    await expect(page.getByLabel(/calculator/)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test('the calculator keeps time without animation frames', async ({ page }) => {
  // Some environments (background tabs, headless runners) never fire
  // animation frames; the clock must not depend on them.
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0;
  });
  await open(page, '/hp12c');
  await page.getByLabel(/calculator/).focus();
  await type(page, ['7', 'Enter', '6', '*']);
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?42\.00/);
});

// layout_breakpoints: no sideways scrolling, the faceplate scales to its
// column, and the panels sit where they should at every width.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { calculator } from './helpers';

const WIDTHS = [320, 390, 768, 1024, 1279, 1280, 1440, 1920];

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return b;
};

const stack = (page: Page) => page.getByTestId('stack-panel').locator('> div');
const tape = (page: Page) => page.getByRole('log', { name: 'Paper tape' }).locator('..');

async function checkCommon(page: Page, width: number) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `horizontal overflow at ${width}`).toBeLessThanOrEqual(0);

  // The faceplate fills its column up to 600 px, keeping its proportions.
  // It rescales after the resize settles (a scrollbar may come or
  // go), so wait for it to fill its column.
  await expect
    .poll(async () => {
      const column = await calculator(page).locator('..').evaluate((e) => e.getBoundingClientRect().width);
      const face = await calculator(page).boundingBox();
      return Math.abs((face?.width ?? 0) - Math.min(600, column));
    })
    .toBeLessThan(1);
  const calc = await box(calculator(page));
  expect(Math.abs(calc.height - (calc.width * 375) / 600)).toBeLessThan(1);
  expect(calc.x).toBeGreaterThanOrEqual(0);
  expect(calc.x + calc.width).toBeLessThanOrEqual(width);

  // Every button of the row shows its whole label inside the screen.
  for (const name of ['Share memory', 'Save memory', 'Load memory', 'Program editor']) {
    const button = page.getByRole('button', { name });
    const b = await box(button);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(width);
    expect(await button.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  }
  return calc;
}

test.describe('layout_breakpoints', () => {
  // One sweep of sizes is enough; it runs in the desktop project.
  test.beforeEach(() => test.skip(test.info().project.name !== 'desktop'));

  test('12c', async ({ page }) => {
    await page.goto('/hp12c');
    await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(100);
      const calc = await checkCommon(page, width);
      const toggle = page.getByRole('button', { name: /workstation panels/ });
      const jump = page.getByRole('button', { name: 'Jump to calculator' });
      if (width < 1024) {
        await expect(jump).toBeVisible();
        await expect(stack(page)).toBeHidden();
        await expect(tape(page)).toBeHidden();
        await toggle.click();
      } else {
        await expect(jump).toBeHidden();
        await expect(toggle).toBeHidden();
      }
      const [s, t] = [await box(stack(page)), await box(tape(page))];
      if (width < 1280) {
        // calculator, then stack, then tape, one below the other
        expect(calc.y + calc.height, `${width}: stack below the calculator`).toBeLessThan(s.y);
        expect(s.y + s.height, `${width}: tape below the stack`).toBeLessThan(t.y);
        expect(Math.abs(s.x + s.width / 2 - (calc.x + calc.width / 2))).toBeLessThan(2);
        expect(s.width).toBeLessThanOrEqual(width < 1024 ? 360 : 256);
        expect(t.height).toBeLessThanOrEqual(400.5);
      } else {
        // stack | calculator | tape, tops aligned
        expect(s.x + s.width).toBeLessThan(calc.x);
        expect(calc.x + calc.width).toBeLessThan(t.x);
        expect(Math.abs(s.y - calc.y)).toBeLessThan(1);
        expect(Math.abs(t.y - calc.y)).toBeLessThan(1);
        expect(calc.width).toBe(600);
      }
      if (width < 1024) await toggle.click();
    }
  });

  test('15c', async ({ page }) => {
    await page.goto('/hp15c');
    await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(100);
      const calc = await checkCommon(page, width);
      const t = await box(tape(page));
      if (width < 1280) {
        await expect(stack(page)).toBeHidden();
        expect(calc.y + calc.height).toBeLessThan(t.y);
      } else {
        const s = await box(stack(page));
        expect(s.x + s.width).toBeLessThan(calc.x);
        expect(calc.x + calc.width).toBeLessThan(t.x);
        expect(calc.width).toBe(600);
      }
    }
  });
});

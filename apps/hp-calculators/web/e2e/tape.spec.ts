import { expect, test, type Page } from '@playwright/test';
import { calculator, open, type } from './helpers';

async function calculatorFocus(page: Page) {
  await page.getByLabel(/calculator\./).focus();
}

const tape = (page: Page) => page.getByRole('log', { name: 'Paper tape' });
const lines = async (page: Page) => (await tape(page).locator('div').allTextContents()).filter((l) => l !== 'No operations yet');

async function showPanels(page: Page, project: string) {
  if (project !== 'phone') return;
  const toggle = page.getByRole('button', { name: 'Show workstation panels' });
  if (await toggle.isVisible()) await toggle.click();
  await calculator(page).focus();
}

test('12c tape: register lines on load, completed results only, CLR and COPY', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '/hp12c');
  await showPanels(page, info.project.name);
  await expect.poll(() => lines(page)).toEqual(['n: 0.00', 'i: 0.00', 'PV: 0.00', 'PMT: 0.00', 'FV: 0.00']);
  await type(page, ['1', '5', 'Enter', '1', '+', '2', '*']);
  await expect.poll(() => lines(page)).toEqual(['n: 0.00', 'i: 0.00', 'PV: 0.00', 'PMT: 0.00', 'FV: 0.00', 'X: 15.00', 'X: 16.00', 'X: 32.00']);

  await page.getByRole('button', { name: 'COPY' }).click();
  await expect(page.getByRole('status')).toHaveText(/History copied to clipboard/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'n: 0.00\ni: 0.00\nPV: 0.00\nPMT: 0.00\nFV: 0.00\nX: 15.00\nX: 16.00\nX: 32.00',
  );

  await page.getByRole('button', { name: 'CLR' }).click();
  await expect(tape(page)).toHaveText('No operations yet');
  await calculator(page).focus();
  await type(page, ['3', '+']);
  await expect.poll(() => lines(page)).toEqual(['X: 35.00']);
});

test('15c tape starts with X and logs the restored X after a reload', async ({ page }) => {
  await open(page, '/hp15c');
  await expect.poll(() => lines(page)).toEqual(['X: 0.00']);
  await type(page, ['3', '6', 'Enter']);
  await expect.poll(() => lines(page)).toEqual(['X: 0.00', 'X: 36.00']);
  await page.reload();
  await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => lines(page)).toEqual(['X: 36.00']);
});

test('a running program writes one line, when it stops', async ({ page }, info) => {
  await open(page, '/hp12c');
  await showPanels(page, info.project.name);
  // f P/R; 1 + g GTO 01; f P/R; R/S ... R/S
  await type(page, ['f', '[', '1', '+', 'g', 'd', '0', '1', 'f', '[']);
  const before = (await lines(page)).length;
  await page.keyboard.press('[');
  await page.waitForTimeout(1500);
  expect((await lines(page)).length).toBe(before);
  await page.keyboard.press('[');
  await expect.poll(async () => (await lines(page)).length).toBe(before + 1);
  await page.waitForTimeout(300);
  const all = await lines(page);
  expect(all.length).toBe(before + 1);
  expect(all.at(-1)).toMatch(/^X: \d+\.00$/);
});

test('the newest line stays in view, and the tape keeps 50 lines', async ({ page }, info) => {
  await open(page, '/hp15c');
  await showPanels(page, info.project.name);
  await type(page, ['1', 'Enter']);
  for (let i = 0; i < 55; i++) await type(page, ['1', '+']);
  await expect.poll(() => lines(page)).toHaveLength(50);
  const all = await lines(page);
  expect(all.at(-1)).toBe('X: 56.00');
  expect(new Set(all).size).toBe(50);
  // The list is scrolled to its newest line.
  await expect
    .poll(() =>
      tape(page).evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight),
    )
    .toBeLessThanOrEqual(1);
});

test('a tape scrolled up by the user stays where it is; back at the bottom it follows again', async ({ page }, info) => {
  await open(page, '/hp15c');
  await showPanels(page, info.project.name);
  await type(page, ['1', 'Enter']);
  for (let i = 0; i < 30; i++) await type(page, ['1', '+']);
  const log = tape(page);
  const gap = () => log.evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight);
  await expect.poll(gap).toBeLessThanOrEqual(1);
  // Scroll up with the mouse wheel, as a person would.
  await log.hover();
  await page.mouse.wheel(0, -5000);
  await expect.poll(() => log.evaluate((list) => list.scrollTop)).toBeLessThan(5);
  await calculatorFocus(page);
  await type(page, ['1', '+']);
  await page.waitForTimeout(300);
  expect(await log.evaluate((list) => list.scrollTop)).toBeLessThan(5);
  // Back at the bottom, it follows new lines again.
  await log.hover();
  await page.mouse.wheel(0, 10000);
  await expect.poll(gap).toBeLessThanOrEqual(1);
  await calculatorFocus(page);
  await type(page, ['1', '+']);
  await expect.poll(gap).toBeLessThanOrEqual(1);
});

import { expect, type Page } from '@playwright/test';

export const calculator = (page: Page) => page.getByRole('group', { name: /calculator/ });

/** Opens a calculator page with cleared memory and focuses the calculator. */
export async function open(page: Page, path: string, { fresh = true } = {}) {
  if (fresh) await page.addInitScript(() => {
    if (!sessionStorage.getItem('opened')) {
      localStorage.clear();
      sessionStorage.setItem('opened', '1');
    }
  });
  await page.goto(path);
  await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
  await calculator(page).focus();
}

/**
 * Types like a person: keys pressed within the 25 ms after a result are
 * buffered (one slot), exactly as on the calculator.
 */
export async function type(page: Page, keys: string[]) {
  for (const k of keys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(60);
  }
}

export const pill = (page: Page, name: string) => page.locator(`[data-pill="${name}"]`);

import { expect, test } from '@playwright/test';

const desktop = (name: string) => name === 'desktop';

test('page titles and the root redirect', async ({ page }) => {
  await page.goto('/hp12c');
  await expect(page).toHaveTitle('HP 12C Financial Calculator (RPN) | HP Calculators');
  await page.goto('/hp15c');
  await expect(page).toHaveTitle('HP 15C Scientific Calculator (RPN) | HP Calculators');
  await page.goto('/');
  await expect(page).toHaveURL(/\/hp12c$/);
  await expect(page.getByTestId('faceplate')).toBeVisible();
  await expect(page.getByTestId('faceplate')).toHaveAttribute('data-model', '12c');
});

test('header: brand, page switch with the active page, footer brand', async ({ page }, info) => {
  await page.goto('/hp15c');
  const header = page.locator('header');
  await expect(header.getByRole('link', { name: 'HP Calculators' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Global' });
  if (desktop(info.project.name)) {
    const pill15 = nav.getByRole('link', { name: '15C Scientific' });
    await expect(pill15).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: '12C Financial' })).not.toHaveAttribute('aria-current');
    // The switch sits centered in the header, at the same height as the brand.
    const box = (await pill15.locator('..').boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(2);
    const brand = (await header.getByRole('link', { name: 'HP Calculators' }).boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (brand.y + brand.height / 2))).toBeLessThan(2);
    await expect(page.getByRole('button', { name: 'Open main menu' })).toBeHidden();
    await nav.getByRole('link', { name: '12C Financial' }).click();
    await expect(page).toHaveURL(/\/hp12c$/);
  } else {
    await expect(nav.getByRole('link', { name: '15C Scientific' })).toBeHidden();
    await page.getByRole('button', { name: 'Open main menu' }).click();
    const menu = page.getByRole('dialog');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('link', { name: '15C Scientific' })).toHaveAttribute('aria-current', 'page');
    // The menu covers the screen without scrolling it sideways.
    const box = (await menu.boundingBox())!;
    expect(box.x).toBe(0);
    expect(box.width).toBe(390);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await page.getByRole('button', { name: 'Open main menu' }).click();
    await menu.getByRole('button', { name: 'Close menu' }).click();
    await expect(menu).toBeHidden();
    await page.getByRole('button', { name: 'Open main menu' }).click();
    await menu.getByRole('link', { name: '12C Financial' }).click();
    await expect(page).toHaveURL(/\/hp12c$/);
  }
  await expect(page.locator('footer').getByText('HP Calculators')).toBeVisible();
});

test('Inter is self-hosted and nothing loads from another origin', async ({ page }) => {
  const foreign: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol !== 'data:') foreign.push(r.url());
  });
  for (const path of ['/hp12c', '/hp15c']) {
    await page.goto(path);
    await expect(page.getByLabel(/calculator/).first()).toHaveAttribute('data-ready', 'true');
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Inter' && f.status === 'loaded');
    });
    expect(loaded).toBe(true);
  }
  expect(foreign).toEqual([]);
});

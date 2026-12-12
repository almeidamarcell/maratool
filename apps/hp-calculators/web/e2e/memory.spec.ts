import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { calculator, open, type } from './helpers';

const lcd = (page: Page) => page.getByTestId('lcd');
const notice = (page: Page) => page.getByTestId('notice');

async function load(page: Page, name: string, text: string | Buffer) {
  await page.getByTestId('load-memory-input').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
}

async function save(page: Page): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save memory' }).click()]);
  return { name: download.suggestedFilename(), text: readFileSync(await download.path()).toString() };
}

for (const model of ['12c', '15c'] as const) {
  test(`${model}: save then load restores the state`, async ({ page }) => {
    await open(page, `/hp${model}`);
    await type(page, ['4', '2', 'Enter', '7']);
    await page.waitForTimeout(100);
    const file = await save(page);
    expect(file.name).toBe(`hp${model}-memory.txt`);
    const saved = JSON.parse(file.text);
    expect(saved).toMatchObject({ format: 'hp-calculators/1', model, stack: { x: 7, y: 42 } });
    expect(file.text).toMatch(new RegExp(`^\\{\\n  "format": "hp-calculators/1",\\n  "model": "${model}",\\n  "stack": \\{\\n    "x": 7,`));

    await calculator(page).focus();
    await type(page, ['Enter', '+', '9', '*']);
    await expect(lcd(page)).toHaveAttribute('data-text', /^ ?126\.00/);
    await load(page, file.name, file.text);
    await expect(notice(page)).toHaveText(/Memory loaded successfully!/);
    await expect(lcd(page)).toHaveAttribute('data-text', /^ ?7\.00/);
    await expect(page.getByRole('status')).toBeVisible();
  });
}

test('load_errors_are_reported: other model, garbage, empty and huge files leave the state alone', async ({ page }) => {
  await open(page, '/hp12c');
  await type(page, ['4', '2', 'Enter']);
  await expect(lcd(page)).toHaveAttribute('data-text', /^ ?42\.00/);
  const cases: [string, string | Buffer, RegExp][] = [
    ['hp15c-memory.txt', '{\n  "format": "hp-calculators/1",\n  "model": "15c",\n  "stack": {"x": 5}\n}', /for the HP-15C, not the HP-12C/],
    ['notes.txt', 'shopping list: eggs', /not a calculator memory file/],
    ['broken.txt', '{ "format": "hp-calculators/1", "model": "12c", "stack": ', /not a calculator memory file/],
    ['other.txt', '{ "x": 5 }', /format is not supported/],
    ['empty.txt', '', /empty/],
    ['huge.txt', Buffer.alloc(2 * 1024 * 1024, 0x20), /too large/],
  ];
  for (const [name, text, message] of cases) {
    await load(page, name, text);
    const alert = page.getByRole('alert');
    await expect(alert).toHaveText(message);
    await expect(alert).not.toHaveText(/successfully/);
    await expect(lcd(page)).toHaveAttribute('data-text', /^ ?42\.00/);
    await alert.getByRole('button', { name: 'Dismiss' }).click();
  }
});

test.describe('share_fallbacks', () => {
  test('native share sheet with the memory file', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { shared: unknown[] };
      w.shared = [];
      Object.defineProperty(navigator, 'canShare', { value: (d: ShareData) => !!d.files?.length });
      Object.defineProperty(navigator, 'share', {
        value: async (d: ShareData) => {
          w.shared.push({ title: d.title, text: d.text, name: d.files![0].name, body: await d.files![0].text() });
        },
      });
    });
    await open(page, '/hp15c');
    await page.getByRole('button', { name: 'Share memory' }).click();
    const read = () => page.evaluate(() => (window as unknown as { shared: { title: string; text: string; name: string; body: string }[] }).shared);
    await expect.poll(async () => (await read()).length).toBe(1);
    const shared = await read();
    expect(shared[0]).toMatchObject({ title: 'HP-15C memory', text: 'HP-15C calculator memory', name: 'hp15c-memory.txt' });
    expect(shared[0].body).toMatch(/"model": "15c"/);
    await expect(notice(page)).toHaveCount(0);
  });

  test('no file sharing: the memory goes to the clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { value: undefined });
    });
    await open(page, '/hp12c');
    await page.getByRole('button', { name: 'Share memory' }).click();
    await expect(page.getByRole('status')).toHaveText(
      /Sharing files is not supported on this browser\. Memory data has been copied to clipboard!/,
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^\{\n {2}"format": "hp-calculators\/1",\n {2}"model": "12c"/);
  });

  test('clipboard blocked as well: a visible error', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { value: undefined });
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new DOMException('blocked', 'NotAllowedError')) },
      });
    });
    await open(page, '/hp12c');
    await page.getByRole('button', { name: 'Share memory' }).click();
    await expect(page.getByRole('alert')).toHaveText(/clipboard is blocked/);
  });
});

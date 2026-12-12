// The program editor window: opening it, its link to the calculator tab,
// editing, read-only modes, hints and help.
import { expect, test, type Page } from '@playwright/test';
import { calculator, open, type } from './helpers';

// Popup windows are a desktop feature; the phone project only checks the button.
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop'));

const line = (popup: Page, n: number) => popup.locator(`#ramtable tr[data-line="${n}"]`);

async function openEditor(page: Page): Promise<Page> {
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Program editor' }).click()]);
  await popup.waitForLoadState();
  await expect(line(popup, 1)).toBeVisible();
  return popup;
}

test.describe('opening', () => {
  test('one window per click, 960 × 720, named for this tab, on both models', async ({ page, context }) => {
    for (const path of ['/hp12c', '/hp15c']) {
      await open(page, path);
      const popups: Page[] = [];
      context.on('page', (p) => popups.push(p));
      await page.evaluate(() => {
        const real = window.open.bind(window);
        const calls: unknown[][] = [];
        Object.assign(window, { openCalls: calls });
        window.open = (...args: Parameters<typeof window.open>) => {
          calls.push(args);
          return real(...args);
        };
      });
      const popup = await openEditor(page);
      const calls = (await page.evaluate(() => (window as unknown as { openCalls: unknown[][] }).openCalls)) as string[][];
      expect(calls).toHaveLength(1);
      expect(calls[0][2]).toBe('width=960,height=720');
      await page.waitForTimeout(300);
      expect(popups).toHaveLength(1);
      expect(popup.url()).toMatch(new RegExp(`/editor/${path.slice(3)}\\?id=[a-z0-9]+$`));
      expect(await popup.evaluate(() => window.name)).toMatch(/^hpcalc-editor-1[25]c-[a-z0-9]+$/);
      await expect(popup).toHaveTitle(path === '/hp12c' ? '12C Program Editor' : '15C Program Editor');
      context.removeAllListeners('page');
      await popup.close();
    }
  });
});

test('tabs_are_isolated: two calculator tabs of one model each drive only their own editor', async ({ page, context }) => {
  await open(page, '/hp12c');
  const editorA = await openEditor(page);
  const pageB = await context.newPage();
  await open(pageB, '/hp12c');
  const editorB = await openEditor(pageB);
  expect(editorA.url()).not.toBe(editorB.url());

  // Keying a step into tab A shows in editor A only.
  await page.bringToFront();
  await calculator(page).focus();
  await type(page, ['f', '[', '7', 'f', '[']);
  await expect(editorA.locator('#ramop1')).toHaveValue('07');
  await expect(editorB.locator('#ramop1')).toHaveValue('43.33.00');

  // A command from editor B reaches tab B only.
  await line(editorB, 5).locator('td').first().click();
  await expect(line(editorB, 5)).toHaveClass(/instruction_highlight/);
  await expect(line(editorA, 0)).toHaveClass(/instruction_highlight/);
  await expect(line(editorA, 5)).not.toHaveClass(/instruction_highlight/);
});

test.describe('connection_loss', () => {
  const status = (popup: Page) => popup.getByRole('status');

  test('the calculator tab closing: the editor says so at once', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await expect(status(editor)).toHaveCount(0);
    await page.close();
    await expect(status(editor)).toContainText('Lost the connection');
    // It promises only what works: a reload or a restored tab reconnects; a
    // newly opened calculator needs a new editor.
    await expect(status(editor)).toContainText('reload');
    await expect(status(editor)).toContainText('Program editor button');
  });

  test('the calculator tab reloading: lost, then reconnected with the reloaded state', async ({ page }) => {
    await open(page, '/hp15c');
    const editor = await openEditor(page);
    await page.reload();
    await expect(calculator(page)).toHaveAttribute('data-ready', 'true');
    await expect(status(editor)).toHaveCount(0, { timeout: 8000 });
    await calculator(page).focus();
    await type(page, ['g', '[', '4', 'g', '[']);
    await expect(editor.locator('#ramop1')).toHaveValue('04');
  });

  test('a calculator that stops answering times out', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await page.evaluate(() => {
      BroadcastChannel.prototype.postMessage = () => {};
    });
    await expect(status(editor)).toContainText('Lost the connection', { timeout: 8000 });
  });

  test('an editor opened without a calculator explains itself', async ({ page }) => {
    await page.goto('/editor/12c');
    await expect(page.getByText('Open the program editor from the calculator page')).toBeVisible();
  });
});

const opcodeCell = (popup: Page, n: number) => popup.locator(`#ramop${n}`);
const mnemonicCell = (popup: Page, n: number) => popup.locator(`#rammn${n}`);
const reg = (popup: Page, name: string) => popup.locator('#dbgcstack tr').filter({ has: popup.locator('td', { hasText: new RegExp(`^${name}$`) }) }).locator('td').nth(1);

test.describe('editing', () => {
  test('cells store steps; + inserts and − deletes; Enter and the arrows move between lines', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await opcodeCell(editor, 1).fill('44.40.01');
    await opcodeCell(editor, 1).press('Enter');
    await expect(opcodeCell(editor, 2)).toBeFocused();
    await expect(mnemonicCell(editor, 1)).toHaveValue('STO + 1');
    await mnemonicCell(editor, 2).fill('gto 07');
    await mnemonicCell(editor, 2).press('ArrowDown');
    await expect(mnemonicCell(editor, 3)).toBeFocused();
    await expect(opcodeCell(editor, 2)).toHaveValue('43.33.07');
    await expect(mnemonicCell(editor, 2)).toHaveValue('GTO 07');
    await mnemonicCell(editor, 3).press('ArrowUp');
    await expect(mnemonicCell(editor, 2)).toBeFocused();
    await mnemonicCell(editor, 2).blur();

    await editor.getByRole('button', { name: 'Insert a line at 01' }).click();
    await expect(opcodeCell(editor, 1)).toHaveValue('00');
    await expect(opcodeCell(editor, 2)).toHaveValue('44.40.01');
    await editor.getByRole('button', { name: 'Delete line 01' }).click();
    await expect(opcodeCell(editor, 1)).toHaveValue('44.40.01');
    await expect(opcodeCell(editor, 99)).toHaveValue('43.33.00');

    // The line pointer, and a single step from it, show on the calculator.
    await line(editor, 2).locator('td').first().click();
    await expect(line(editor, 2)).toHaveClass(/instruction_highlight/);
    await expect(reg(editor, 'IP')).toHaveText('2');
    await editor.getByRole('button', { name: 'Step' }).click();
    await expect(reg(editor, 'IP')).toHaveText('7');
  });

  test('registers and memory follow the calculator (12C)', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await page.bringToFront();
    await calculator(page).focus();
    await type(page, ['3', '2', 'Enter', '1', 's', '4', 'g', '7']);
    await expect(reg(editor, 'X')).toHaveText('1');
    await expect(reg(editor, 'Y')).toHaveText('32');
    await expect(reg(editor, 'Ann.')).toHaveText('B');
    await expect(reg(editor, 'PMT')).toHaveText('0');
    await expect(editor.locator('#dbgmemorytable th').nth(2)).toHaveText('Memory | CFj');
    const row4 = editor.locator('#dbgmemorytable tr').nth(5).locator('td');
    await expect(row4).toHaveText(['Σy', '04', '1', '1']);
    await expect(editor.getByText('Flags')).toHaveCount(0);
  });

  test('registers and memory follow the calculator (15C)', async ({ page }) => {
    await open(page, '/hp15c');
    const editor = await openEditor(page);
    await page.bringToFront();
    await calculator(page).focus();
    await type(page, ['g', '4', '3', 'g', '8']);
    await expect(reg(editor, 'Flags')).toHaveText('3');
    await expect(reg(editor, 'Ann.')).toHaveText('r');
    await expect(reg(editor, 'I')).toHaveText('0');
    await expect(editor.locator('#dbgmemorytable th').nth(2)).toHaveText('Memory');
    await expect(editor.locator('#dbgmemorytable tr').nth(3).locator('td').first()).toHaveText('Σn');
    await expect(editor.getByText('PMT')).toHaveCount(0);
  });

  test('invalid_entry_on_blur: marked while typing; on leaving, the 0 step (12C)', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await opcodeCell(editor, 3).fill('43.334.00');
    await expect(opcodeCell(editor, 3)).toHaveClass(/badvalue/);
    await opcodeCell(editor, 3).fill('43.33.04');
    await expect(opcodeCell(editor, 3)).not.toHaveClass(/badvalue/);
    await opcodeCell(editor, 3).fill('nonsense');
    await opcodeCell(editor, 3).blur();
    await expect(opcodeCell(editor, 3)).not.toHaveClass(/badvalue/);
    await expect(opcodeCell(editor, 3)).toHaveValue('00');
    await expect(mnemonicCell(editor, 3)).toHaveValue('0');
    await mnemonicCell(editor, 4).fill('STO  + 1');
    await expect(mnemonicCell(editor, 4)).toHaveClass(/badvalue/);
    await mnemonicCell(editor, 4).blur();
    await expect(mnemonicCell(editor, 4)).toHaveValue('0');
  });

  test('invalid_entry_on_blur: 15C lines past the program end store nothing', async ({ page }) => {
    await open(page, '/hp15c');
    const editor = await openEditor(page);
    await expect(opcodeCell(editor, 1)).toHaveValue('');
    await opcodeCell(editor, 1).fill('bad');
    await opcodeCell(editor, 1).blur();
    await expect(opcodeCell(editor, 1)).toHaveValue('');
    await opcodeCell(editor, 3).fill('01');
    await opcodeCell(editor, 3).blur();
    await expect(opcodeCell(editor, 3)).toHaveValue('');
    await mnemonicCell(editor, 1).fill('lbl a');
    await mnemonicCell(editor, 1).press('Enter');
    await expect(opcodeCell(editor, 1)).toHaveValue('42.21.11');
    await expect(mnemonicCell(editor, 2)).toBeFocused();
    await mnemonicCell(editor, 2).fill('x');
    await mnemonicCell(editor, 2).blur();
    await expect(opcodeCell(editor, 2)).toHaveValue('20');
    await opcodeCell(editor, 1).fill('junk');
    await opcodeCell(editor, 1).blur();
    await expect(mnemonicCell(editor, 1)).toHaveValue('0');
  });
});

test('read_only_by_mode: edits only in run mode; Run/Stop and Step as the mode allows', async ({ page }) => {
  await open(page, '/hp12c');
  const editor = await openEditor(page);
  const run = editor.getByRole('button', { name: 'Run/Stop' });
  const step = editor.getByRole('button', { name: 'Step' });
  const status = reg(editor, 'Status');
  const editable = async (on: boolean) => {
    for (const cell of [opcodeCell(editor, 5), mnemonicCell(editor, 5), editor.getByRole('button', { name: 'Insert a line at 05' }), editor.getByRole('button', { name: 'Delete line 05' })]) {
      if (on) await expect(cell).toBeEnabled();
      else await expect(cell).toBeDisabled();
    }
  };
  await expect(status).toHaveText('INTERACTIVE');
  await expect(run).toBeEnabled();
  await expect(step).toBeEnabled();
  await editable(true);

  // Program mode on the calculator.
  await page.bringToFront();
  await calculator(page).focus();
  await type(page, ['f', '[']);
  await expect(status).toHaveText('PROGRAMMING');
  await expect(run).toBeDisabled();
  await expect(step).toBeDisabled();
  await editable(false);
  await type(page, ['f', '[']);
  await expect(status).toHaveText('INTERACTIVE');

  // Running: 1 + GTO 01 forever; only Run/Stop works, and it stops.
  await opcodeCell(editor, 1).fill('01');
  await opcodeCell(editor, 2).fill('40');
  await opcodeCell(editor, 3).fill('43.33.01');
  await opcodeCell(editor, 3).blur();
  await expect(mnemonicCell(editor, 3)).toHaveValue('GTO 01');
  await run.click();
  await expect(status).toHaveText('RUNNING');
  await expect(run).toBeEnabled();
  await expect(step).toBeDisabled();
  await editable(false);
  await run.click();
  await expect(status).toHaveText('INTERACTIVE');
  await editable(true);

  // Waiting for the key that runs a step (SST on the calculator).
  await page.bringToFront();
  await calculator(page).focus();
  await page.keyboard.down(']');
  await expect(status).toHaveText('STEPPING');
  await expect(run).toBeDisabled();
  await expect(step).toBeDisabled();
  await editable(false);
  await page.keyboard.up(']');
});

test.describe('hints and help', () => {
  test('a focused cell shows matching steps; clicking one stores it', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await opcodeCell(editor, 1).click();
    // The register and memory columns give way to the hints.
    await expect(editor.locator('#dbgcstack')).toBeHidden();
    const hints = editor.getByRole('table', { name: 'Matching steps' });
    await expect(hints).toBeVisible();
    await opcodeCell(editor, 1).fill('43.33.1');
    await expect(hints.locator('tr')).toHaveCount(10);
    await expect(hints.locator('tr').first()).toHaveText(/43\.33\.10\s*GTO 10/);
    await hints.locator('tr', { hasText: 'GTO 15' }).click();
    await expect(opcodeCell(editor, 1)).toBeFocused();
    await expect(opcodeCell(editor, 1)).toHaveValue('43.33.15');
    await opcodeCell(editor, 1).blur();
    await expect(mnemonicCell(editor, 1)).toHaveValue('GTO 15');
    // Leaving the cell brings the registers back.
    await expect(editor.locator('#dbgcstack')).toBeVisible();
    await expect(hints).toBeHidden();
  });

  test('mnemonic hints match in any case, and nothing matching says so', async ({ page }) => {
    await open(page, '/hp15c');
    const editor = await openEditor(page);
    await mnemonicCell(editor, 1).click();
    await mnemonicCell(editor, 1).fill('lbl a');
    const hints = editor.getByRole('table', { name: 'Matching steps' });
    await expect(hints.locator('tr').first()).toHaveText(/LBL a\s*42\.21\.11/);
    await mnemonicCell(editor, 1).fill('zzz');
    await expect(hints.locator('tr')).toHaveText(['(none)(none)']);
  });

  test('hovering the keypad lists what a key stores', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await opcodeCell(editor, 1).click();
    const img = editor.locator('#hintimg');
    await expect(img).toBeVisible();
    const box = await img.boundingBox();
    if (!box) throw new Error('no keypad image');
    // yˣ: first column, second row; its f and g forms are listed too.
    await editor.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.37);
    const text = editor.getByTestId('key-hint');
    await expect(text).toContainText('Key 21');
    await expect(text).toContainText('42.21');
    await expect(text).toContainText('43.21');
  });

  test('with hints turned off, the columns stay put', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    await editor.getByLabel('Show hints for opcodes').uncheck();
    await opcodeCell(editor, 1).click();
    await expect(editor.locator('#dbgcstack')).toBeVisible();
    await expect(editor.getByRole('table', { name: 'Matching steps' })).toHaveCount(0);
  });

  test('Help opens the help page', async ({ page }) => {
    await open(page, '/hp12c');
    const editor = await openEditor(page);
    const [help] = await Promise.all([editor.waitForEvent('popup'), editor.getByRole('button', { name: 'Help' }).click()]);
    await help.waitForLoadState();
    await expect(help.getByRole('heading', { level: 1 })).toContainText('Program editor');
  });
});

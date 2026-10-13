import { expect, test } from '@playwright/test';

for (const [model, title, examples] of [
  ['12c', 'Keyboard Shortcuts Map (HP12C Financial)', [['n', ['N']], ['ENTER', ['Enter', 'Space']], ['R↓', ['D', '(']]]],
  ['15c', 'Keyboard Shortcuts Map (HP15C Scientific)', [['√x', ['A']], ['Backspace', ['⌫', 'Z']], ['R↓', ['N', '(']]]],
] as const) {
  test(`${model}: the shortcuts map opens and lists the keys`, async ({ page }, info) => {
    await page.goto(`/hp${model}`);
    const summary = page.locator('summary', { hasText: 'Keyboard Shortcuts' });
    await expect(summary).toBeVisible();
    const hint = summary.getByText('(Click calculator to activate)');
    if (info.project.name === 'phone') await expect(hint).toBeHidden();
    else await expect(hint).toBeVisible();
    const map = page.getByRole('figure', { name: title });
    await expect(map).toBeHidden();
    await summary.click();
    await expect(map).toBeVisible();
    await expect(map.getByRole('listitem')).toHaveCount(39);
    for (const [name, keys] of examples) {
      const item = map.getByRole('listitem').filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`) });
      await expect(item).toHaveCount(1);
      await expect(item.locator('kbd')).toHaveText([...keys]);
    }
    // Every key sits inside the map, nothing spills sideways.
    const box = (await map.boundingBox())!;
    for (const item of await map.getByRole('listitem').all()) {
      const b = (await item.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    }
    await summary.click();
    await expect(map).toBeHidden();
  });
}

import { expect, test } from '@playwright/test';
import { open, pill, type } from './helpers';

test('12c pills follow g BEG/END, g D.MY/M.DY and f n', async ({ page }) => {
  await open(page, '/hp12c');
  await expect(pill(page, 'begin')).toHaveText('END');
  await expect(pill(page, 'date')).toHaveText('M.DY');
  await expect(pill(page, 'decimals')).toHaveText('DP:2');
  await type(page, ['g', '7', 'g', '4', 'f', '5']);
  await expect(pill(page, 'begin')).toHaveText('BEGIN');
  await expect(pill(page, 'begin')).toHaveAttribute('data-active', 'true');
  await expect(pill(page, 'date')).toHaveText('D.MY');
  await expect(pill(page, 'date')).toHaveAttribute('data-active', 'true');
  await expect(pill(page, 'decimals')).toHaveText('DP:5');
  await type(page, ['g', '8', 'g', '5']);
  await expect(pill(page, 'begin')).toHaveText('END');
  await expect(pill(page, 'date')).toHaveText('M.DY');
});

test('15c pills follow g RAD/GRD, g P/R and complex mode', async ({ page }) => {
  await open(page, '/hp15c');
  await expect(pill(page, 'angle')).toHaveText('DEG');
  await expect(pill(page, 'program')).toHaveText('RUN');
  await expect(pill(page, 'complex')).toHaveAttribute('data-active', 'false');
  await type(page, ['g', '8']);
  await expect(pill(page, 'angle')).toHaveText('RAD');
  await type(page, ['g', '9']);
  await expect(pill(page, 'angle')).toHaveText('GRAD');
  // g SF 8
  await type(page, ['g', '4', '8']);
  await expect(pill(page, 'complex')).toHaveAttribute('data-active', 'true');
  // g P/R (g R/S)
  await type(page, ['g', '[']);
  await expect(pill(page, 'program')).toHaveText('PRGM');
  await expect(pill(page, 'program')).toHaveAttribute('data-active', 'true');
  await type(page, ['g', '[']);
  await expect(pill(page, 'program')).toHaveText('RUN');
});

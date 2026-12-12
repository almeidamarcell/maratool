import { expect, test } from 'vitest';
import { formatValue } from './format';

test('en-US with 2 to 9 decimals, whatever the calculator display mode', () => {
  expect(formatValue(0)).toBe('0.00');
  expect(formatValue(1234.5)).toBe('1,234.50');
  expect(formatValue(1 / 3)).toBe('0.333333333');
  expect(formatValue(-400)).toBe('-400.00');
  expect(formatValue(42)).toBe('42.00');
  expect(formatValue(1e-12)).toBe('0.00');
  expect(formatValue(1e20)).toBe('100,000,000,000,000,000,000.00');
});

test('a value the engine could not report reads as zero', () => {
  expect(formatValue(null)).toBe('0.00');
});

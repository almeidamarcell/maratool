import { expect, test } from 'vitest';
import { keyFor, shortcutsOf } from './keymap';

test('digits, point and arithmetic on both models', () => {
  for (const model of ['12c', '15c'] as const) {
    expect(keyFor(model, '7')).toBe(7);
    expect(keyFor(model, '0')).toBe(0);
    expect(keyFor(model, '.')).toBe(48);
    expect(keyFor(model, ',')).toBe(48);
    expect(keyFor(model, '+')).toBe(40);
    expect(keyFor(model, '=')).toBe(40);
    expect(keyFor(model, '-')).toBe(30);
    expect(keyFor(model, '*')).toBe(20);
    expect(keyFor(model, 'x')).toBe(20);
    expect(keyFor(model, '/')).toBe(10);
    expect(keyFor(model, 'Enter')).toBe(36);
    expect(keyFor(model, ' ')).toBe(36);
    expect(keyFor(model, 'f')).toBe(42);
    expect(keyFor(model, 'G')).toBe(43);
  }
});

test('model-specific keys', () => {
  expect(keyFor('12c', 'Backspace')).toBe(98);
  expect(keyFor('15c', 'Backspace')).toBe(35);
  expect(keyFor('12c', 'n')).toBe(11);
  expect(keyFor('15c', 'n')).toBe(33);
  expect(keyFor('12c', 'e')).toBe(26);
  expect(keyFor('15c', 'e')).toBe(15);
  expect(keyFor('15c', 'p')).toBe(26);
  expect(keyFor('12c', 'c')).toBe(35);
  expect(keyFor('15c', 'c')).toBe(13);
});

test('unmapped keys', () => {
  expect(keyFor('12c', 'Shift')).toBeNull();
  expect(keyFor('15c', 'q')).toBeNull();
});

test('shortcuts listed per key, agreeing with keyFor', () => {
  const s12 = shortcutsOf('12c');
  expect(s12.get(36)).toEqual(['Enter', 'Space']);
  expect(s12.get(11)).toEqual(['N']);
  expect(s12.get(20)).toEqual(['*', 'X']);
  expect(s12.get(98)).toEqual(['⌫', 'Z']);
  expect(shortcutsOf('15c').get(35)).toEqual(['⌫', 'Z']);
  expect(shortcutsOf('15c').get(33)).toEqual(['N', '(']);
  for (const model of ['12c', '15c'] as const) {
    for (const [code, labels] of shortcutsOf(model)) {
      for (const label of labels) {
        const key = label === 'Space' ? ' ' : label === '⌫' ? 'Backspace' : label;
        expect(keyFor(model, key)).toBe(code);
      }
    }
  }
});

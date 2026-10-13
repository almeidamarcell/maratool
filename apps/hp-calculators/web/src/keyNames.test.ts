import { expect, test } from 'vitest';
import { hitTest } from './hitTest';
import { codeAt, keysOf } from './keyNames';

const X0 = 32.571;
const Y0 = 113.87;
const DX = 53.524;
const DY = 59.932;

// The key codes of the keyboard, row by row: row and column digits, except
// the digit keys, which carry their own value.
const GRID = [
  [11, 12, 13, 14, 15, 16, 7, 8, 9, 10],
  [21, 22, 23, 24, 25, 26, 4, 5, 6, 20],
  [31, 32, 33, 34, 35, 36, 1, 2, 3, 30],
  [41, 42, 43, 44, 45, 36, 0, 48, 49, 40],
];

test('39 keys per model, ENTER once and two rows tall', () => {
  for (const model of ['12c', '15c'] as const) {
    const keys = keysOf(model);
    expect(keys).toHaveLength(39);
    expect(new Set(keys.map((k) => k.name)).size).toBe(39);
    expect(keys.filter((k) => k.code === 36)).toEqual([{ code: 36, name: 'ENTER', row: 2, col: 5, rowSpan: 2 }]);
  }
});

test('the key codes of every cell', () => {
  for (let row = 0; row < 4; row++) for (let col = 0; col < 10; col++) expect(codeAt(row, col)).toBe(GRID[row][col]);
  for (const model of ['12c', '15c'] as const) {
    for (const k of keysOf(model)) expect(GRID[k.row][k.col]).toBe(k.code);
  }
});

test('the grid agrees with hit-testing', () => {
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 10; col++) {
      expect(hitTest(X0 + (col + 0.5) * DX, Y0 + (row + 0.5) * DY, 600)?.code).toBe(codeAt(row, col));
    }
  }
});

// Key grid of each model, from its layout: the key code and accessible name
// of every cell (4 rows of 10). ENTER fills two cells of column 5.
import type { Model } from './keymap';
import { LAYOUTS } from './layout';

export const ROWS = 4;
export const COLS = 10;

export interface KeyInfo {
  code: number;
  name: string;
  row: number;
  col: number;
  /** Rows the key covers (ENTER: 2). */
  rowSpan: number;
}

/** The model's keys in reading order, ENTER once. */
export function keysOf(model: Model): KeyInfo[] {
  return [...LAYOUTS[model].keys]
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map(({ code, name, row, col, rowSpan }) => ({ code, name, row, col, rowSpan }));
}

const CODES: number[][] = Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(-1));
for (const k of LAYOUTS['12c'].keys) {
  for (let r = k.row; r < k.row + k.rowSpan; r++) CODES[r][k.col] = k.code;
}

/** Key code of a grid cell (the same on both models). */
export function codeAt(row: number, col: number): number {
  return CODES[row][col];
}

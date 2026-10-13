// Maps a point on the faceplate to the key under it, using the model's
// layout: the keys sit on a grid of 4 rows × 10 columns (ENTER covers two
// rows of one column). The faceplate may be rendered smaller than its layout.
import type { Model } from './keymap';
import { LAYOUTS } from './layout';

export const FACE_WIDTH = LAYOUTS['12c'].size.width;
export const FACE_HEIGHT = LAYOUTS['12c'].size.height;

export interface Hit {
  code: number;
  row: number;
  col: number;
}

/** The key covering a grid cell, or undefined. */
function keyAtCell(model: Model, row: number, col: number) {
  return LAYOUTS[model].keys.find((k) => k.col === col && row >= k.row && row < k.row + k.rowSpan);
}

/**
 * `x`, `y` are relative to the faceplate's top-left corner in CSS pixels;
 * `renderedWidth` is the faceplate's current on-screen width.
 */
export function hitTest(x: number, y: number, renderedWidth: number, model: Model = '12c'): Hit | null {
  const { size, keyboard } = LAYOUTS[model];
  const grid = keyboard.grid;
  const s = renderedWidth / size.width;
  const lx = x / s - grid.x;
  const ly = y / s - grid.y;
  if (lx < 0 || ly < 0 || lx >= grid.cols * grid.cellWidth || ly >= grid.rows * grid.cellHeight) return null;
  const col = Math.floor(lx / grid.cellWidth);
  const row = Math.floor(ly / grid.cellHeight);
  const key = keyAtCell(model, row, col);
  return key ? { code: key.code, row, col } : null;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The area of a key in the faceplate's layout box (ENTER spans two rows). */
export function keyCell(code: number, model: Model = '12c'): Rect | null {
  const key = LAYOUTS[model].keys.find((k) => k.code === code);
  if (!key) return null;
  return { left: key.hit.x, top: key.hit.y, width: key.hit.width, height: key.hit.height };
}

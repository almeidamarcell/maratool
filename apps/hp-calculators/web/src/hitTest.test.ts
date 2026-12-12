import { describe, expect, test } from 'vitest';
import { hitTest, keyCell } from './hitTest';

// Faceplate geometry in the 600 × 375 layout box: the key grid starts at
// (32.571, 113.870); cells are 53.524 × 59.932.
const X0 = 32.571;
const Y0 = 113.87;
const DX = 53.524;
const DY = 59.932;
const center = (col: number, row: number) => [X0 + (col + 0.5) * DX, Y0 + (row + 0.5) * DY] as const;

const close = (actual: object | null, expected: Record<string, number>) => {
  expect(actual).not.toBeNull();
  for (const [k, v] of Object.entries(expected)) expect((actual as Record<string, number>)[k]).toBeCloseTo(v, 2);
};

describe('hitTest', () => {
  test('top-left key at full size', () => {
    const [x, y] = center(0, 0);
    expect(hitTest(x, y, 600)?.code).toBe(11);
  });

  test('same key when the faceplate is rendered at half size', () => {
    const [x, y] = center(0, 0);
    expect(hitTest(x / 2, y / 2, 300)?.code).toBe(11);
  });

  test('digit keys map to their digits', () => {
    expect(hitTest(...center(6, 0), 600)?.code).toBe(7);
    expect(hitTest(...center(8, 2), 600)?.code).toBe(3);
    expect(hitTest(...center(6, 3), 600)?.code).toBe(0);
    expect(hitTest(...center(7, 3), 600)?.code).toBe(48);
  });

  test('both halves of the tall ENTER key are ENTER', () => {
    expect(hitTest(...center(5, 2), 600)?.code).toBe(36);
    expect(hitTest(...center(5, 3), 600)?.code).toBe(36);
  });

  test('the same grid on both models', () => {
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 10; col++) {
        expect(hitTest(...center(col, row), 600, '15c')).toEqual(hitTest(...center(col, row), 600, '12c'));
      }
    }
  });

  test('the LCD area and the margins are not keys', () => {
    expect(hitTest(300, 50, 600)).toBeNull();
    expect(hitTest(10, 200, 600)).toBeNull();
    expect(hitTest(X0 + 10 * DX + 5, 200, 600)).toBeNull();
    expect(hitTest(300, Y0 + 4 * DY + 2, 600)).toBeNull();
  });

  test('keyCell gives the key area, ENTER double height', () => {
    close(keyCell(11), { left: X0, top: Y0, width: DX, height: DY });
    close(keyCell(36), { left: X0 + 5 * DX, top: Y0 + 2 * DY, width: DX, height: 2 * DY });
    expect(keyCell(98)).toBeNull();
  });
});

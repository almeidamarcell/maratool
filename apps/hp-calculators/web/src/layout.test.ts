// The layout files: complete, consistent, and inside the faceplate.
import { describe, expect, test } from 'vitest';
import { LAYOUTS, parseLabel, plainLabel, type Rect } from './layout';

const inside = (r: Rect, outer: Rect) =>
  r.x >= outer.x - 0.01 && r.y >= outer.y - 0.01 && r.x + r.width <= outer.x + outer.width + 0.01 && r.y + r.height <= outer.y + outer.height + 0.01;

describe.each(['12c', '15c'] as const)('%s layout', (model) => {
  const layout = LAYOUTS[model];
  const face = { x: 0, y: 0, ...layout.size };

  test('39 keys covering the 4 × 10 grid once, ENTER two rows', () => {
    expect(layout.model).toBe(model);
    expect(layout.keys).toHaveLength(39);
    const cells = new Set<string>();
    for (const k of layout.keys) for (let r = k.row; r < k.row + k.rowSpan; r++) cells.add(`${r},${k.col}`);
    expect(cells.size).toBe(40);
    expect(layout.keys.filter((k) => k.rowSpan === 2).map((k) => k.code)).toEqual([36]);
    expect(new Set(layout.keys.map((k) => k.code)).size).toBe(39);
  });

  test('every key: cap inside its area, face inside its cap, labels on the key', () => {
    const { grid } = layout.keyboard;
    for (const k of layout.keys) {
      expect(k.hit.x).toBeCloseTo(grid.x + k.col * grid.cellWidth, 2);
      expect(k.hit.y).toBeCloseTo(grid.y + k.row * grid.cellHeight, 2);
      expect(inside(k.hit, face)).toBe(true);
      expect(inside(k.cap, k.hit)).toBe(true);
      expect(inside(k.face, k.cap)).toBe(true);
      expect(plainLabel(k.label.text).length).toBeGreaterThan(0);
      for (const t of [k.label, k.f, k.g]) {
        if (!t) continue;
        expect(layout.fonts.roles[t.role], `${k.name}: role ${t.role}`).toBeDefined();
        expect(t.x).toBeCloseTo(k.cap.x + k.cap.width / 2, 2);
        expect(t.y).toBeGreaterThan(k.hit.y);
        expect(t.y).toBeLessThan(k.hit.y + k.hit.height);
      }
    }
  });

  test('f and g keys are drawn in their colors', () => {
    expect(layout.keys.find((k) => k.code === 42)?.style).toBe('f');
    expect(layout.keys.find((k) => k.code === 43)?.style).toBe('g');
  });

  test('palette and font references resolve', () => {
    for (const role of Object.values(layout.fonts.roles)) {
      expect(layout.fonts.families[role.family]).toBeDefined();
      expect(layout.palette[role.color], role.color).toBeDefined();
    }
    for (const name of [layout.body.fill, layout.plate.fill, layout.lcd.frame.fill, layout.lcd.glass.fill, layout.keyboard.bezel.fill, layout.lcd.segments.on, layout.lcd.segments.off]) {
      expect(layout.palette[name], name).toBeDefined();
    }
  });

  test('LCD: 11 cells inside the glass, nine segment shapes in bit order', () => {
    expect(layout.lcd.cells).toHaveLength(11);
    for (const c of layout.lcd.cells) expect(inside(c, layout.lcd.glass)).toBe(true);
    expect(layout.lcd.segments.order).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'p', 't']);
    for (const s of layout.lcd.segments.order) {
      for (const [x, y] of layout.lcd.segments.shapes[s]) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(layout.lcd.cells[0].width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(layout.lcd.cells[0].height);
      }
    }
    for (const a of layout.annunciators) expect(a.y).toBeLessThan(layout.lcd.glass.y + layout.lcd.glass.height);
  });
});

test('LCD segments: a top, b upper left, c upper right, d middle, e lower left, f lower right, g bottom', () => {
  const { shapes } = LAYOUTS['12c'].lcd.segments;
  const mid = (s: string) => {
    const pts = shapes[s];
    return [pts.reduce((n, p) => n + p[0], 0) / pts.length, pts.reduce((n, p) => n + p[1], 0) / pts.length];
  };
  const [ax, ay] = mid('a');
  const [, dy] = mid('d');
  const [, gy] = mid('g');
  expect(ay).toBeLessThan(dy);
  expect(dy).toBeLessThan(gy);
  expect(mid('b')[0]).toBeLessThan(ax);
  expect(mid('c')[0]).toBeGreaterThan(ax);
  expect(mid('e')[0]).toBeLessThan(mid('f')[0]);
  expect(mid('b')[1]).toBeLessThan(dy);
  expect(mid('e')[1]).toBeGreaterThan(dy);
});

test('label markup', () => {
  expect(parseLabel('y^{x}')).toEqual([
    { text: 'y', shift: 'none' },
    { text: 'x', shift: 'super' },
  ]);
  expect(parseLabel('CF_{j}')).toEqual([
    { text: 'CF', shift: 'none' },
    { text: 'j', shift: 'sub' },
  ]);
  expect(plainLabel('SIN^{−1}')).toBe('SIN−1');
  expect(plainLabel('R/S')).toBe('R/S');
});

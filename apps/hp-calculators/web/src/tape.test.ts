// tape_rules: when the paper tape gets a line, and what it says.
import { describe, expect, test } from 'vitest';
import type { PanelState } from './engine';
import type { Model } from './keymap';
import { TAPE_LIMIT, clearTape, initialTape, tapeStep, type Tape } from './tape';

const base: PanelState = {
  x: 0, y: 0, z: 0, t: 0, financial: [0, 0, 0, 0, 0], begin: false, dayFirst: false, digits: 2, notation: 'fix',
  angle: null, user: false, complex: false, programMode: 'run', line: 0, entering: false,
};

function run(model: Model, panels: Partial<PanelState>[], tape: Tape = initialTape(model)): Tape {
  const financial = model === '12c' ? base.financial : null;
  return panels.reduce((t, p) => tapeStep(model, t, { ...base, financial, ...p }), tape);
}

const REGS_ZERO = ['n: 0.00', 'i: 0.00', 'PV: 0.00', 'PMT: 0.00', 'FV: 0.00'];

describe('initial lines', () => {
  test('12C: the five registers', () => {
    expect(run('12c', [{}]).lines).toEqual(REGS_ZERO);
  });

  test('12C restored with X = 42: the X line, then the registers', () => {
    expect(run('12c', [{ x: 42 }]).lines).toEqual(['X: 42.00', ...REGS_ZERO]);
  });

  test('15C: X only', () => {
    expect(run('15c', [{}]).lines).toEqual(['X: 0.00']);
    expect(run('15c', [{ x: 36 }]).lines).toEqual(['X: 36.00']);
  });

  test('no lines before the first state', () => {
    expect(initialTape('12c').lines).toEqual([]);
  });
});

describe('completed results only', () => {
  // 1 5 ENTER 1 + 2 ×, one state per key.
  const keys: Partial<PanelState>[] = [
    {},
    { x: 1, entering: true },
    { x: 15, entering: true },
    { x: 15, y: 15 },
    { x: 1, y: 15, entering: true },
    { x: 16 },
    { x: 2, y: 16, entering: true },
    { x: 32 },
  ];

  test('12C: no intermediate typing values', () => {
    expect(run('12c', keys).lines).toEqual([...REGS_ZERO, 'X: 15.00', 'X: 16.00', 'X: 32.00']);
  });

  test('15C: same', () => {
    expect(run('15c', keys.map((k) => ({ ...k, financial: null }))).lines).toEqual(['X: 0.00', 'X: 15.00', 'X: 16.00', 'X: 32.00']);
  });

  test('a running program adds one line when it stops', () => {
    const steps: Partial<PanelState>[] = [{}];
    for (let i = 1; i <= 20; i++) steps.push({ x: i, programMode: 'running' }, { x: i, programMode: 'step' });
    steps.push({ x: 20 });
    expect(run('15c', steps).lines).toEqual(['X: 0.00', 'X: 20.00']);
  });

  test('pressing keys in program mode adds nothing', () => {
    expect(run('12c', [{}, { programMode: 'program', line: 1 }, { programMode: 'program', line: 2 }]).lines).toEqual(REGS_ZERO);
  });
});

describe('line formats and dedupe', () => {
  test('12C register changes, in n, i, PV, PMT, FV order, after the X line', () => {
    const lines = run('12c', [{}, { x: 10, financial: [10, 0, 0, 0, 0] }, { x: 5, financial: [10, 5, 0, 0, 0] }, { x: -1000, financial: [10, 5, -1000, 0, 1234.5] }]).lines;
    expect(lines.slice(5)).toEqual(['X: 10.00', 'n: 10.00', 'X: 5.00', 'i: 5.00', 'X: -1,000.00', 'PV: -1,000.00', 'FV: 1,234.50']);
  });

  test('12C: a stack change that leaves X alone repeats nothing (ENTER after a result)', () => {
    expect(run('12c', [{}, { x: 7 }, { x: 7, y: 7 }]).lines).toEqual([...REGS_ZERO, 'X: 7.00']);
  });

  test('the same result twice in a row is one line', () => {
    expect(run('15c', [{}, { x: 3 }, { x: 4 }, { x: 3 }]).lines).toEqual(['X: 0.00', 'X: 3.00', 'X: 4.00', 'X: 3.00']);
    expect(run('12c', [{}, { x: 3 }, { x: 3, y: 1 }, { x: 3, y: 2 }]).lines).toEqual([...REGS_ZERO, 'X: 3.00']);
  });

  test('values use the panel format', () => {
    expect(run('15c', [{ x: 1 / 3 }]).lines).toEqual(['X: 0.333333333']);
  });
});

test(`at most ${TAPE_LIMIT} lines, newest last`, () => {
  const steps: Partial<PanelState>[] = [{}];
  for (let i = 1; i <= 80; i++) steps.push({ x: i });
  const lines = run('15c', steps).lines;
  expect(lines).toHaveLength(TAPE_LIMIT);
  expect(lines[0]).toBe('X: 31.00');
  expect(lines.at(-1)).toBe('X: 80.00');
});

test('CLR empties the tape; the next new result starts it again', () => {
  const cleared = clearTape(run('15c', [{}, { x: 3 }]));
  expect(cleared.lines).toEqual([]);
  expect(run('15c', [{ x: 3 }], cleared).lines).toEqual([]);
  expect(run('15c', [{ x: 4 }], cleared).lines).toEqual(['X: 4.00']);
});

test('an unchanged state returns the same tape object', () => {
  const t = run('12c', [{}]);
  expect(tapeStep('12c', t, { ...base })).toBe(t);
});

test('each line keeps its identity when old lines scroll out', () => {
  // Rendering keys on these ids, so a screen reader hears one new line,
  // not the whole log rewritten, once the tape is full.
  const full = run('15c', Array.from({ length: TAPE_LIMIT + 5 }, (_, i) => ({ x: i + 1 })));
  const next = run('15c', [{ x: 999 }], full);
  expect(next.ids).toHaveLength(TAPE_LIMIT);
  expect(next.ids.slice(0, -1)).toEqual(full.ids.slice(1));
  expect(new Set(next.ids).size).toBe(TAPE_LIMIT);
  expect(next.ids[TAPE_LIMIT - 1]).toBeGreaterThan(full.ids[TAPE_LIMIT - 1]);
});

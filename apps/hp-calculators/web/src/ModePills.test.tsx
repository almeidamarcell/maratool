import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { PanelState } from './engine';
import type { Model } from './keymap';
import { ModePills } from './ModePills';

const base: PanelState = {
  x: 0, y: 0, z: 0, t: 0, financial: [0, 0, 0, 0, 0], begin: false, dayFirst: false, digits: 2, notation: 'fix',
  angle: null, user: false, complex: false, programMode: 'run', line: 0, entering: false,
};

interface Pill {
  name: string;
  label: string;
  active: boolean;
  classes: string;
  dot: string;
}

function pills(model: Model, panel: Partial<PanelState> | null): Pill[] {
  const html = renderToStaticMarkup(<ModePills model={model} panel={panel && { ...base, ...panel }} />);
  const re = /<div data-pill="([^"]+)" data-active="(true|false)" class="([^"]*)">(?:<div class="([^"]*)"><\/div>)?(.*?)<\/div>/g;
  return [...html.matchAll(re)].map(([, name, active, classes, dot, inner]) => ({
    name,
    active: active === 'true',
    classes,
    dot: dot ?? '',
    label: inner.replace(/<[^>]+>/g, ''),
  }));
}

const labels = (ps: Pill[]) => ps.map((p) => p.label);

describe('12C pills', () => {
  test('before the engine is ready: END, M.DY, DP:2, all dim', () => {
    const ps = pills('12c', null);
    expect(labels(ps)).toEqual(['END', 'M.DY', 'DP:2']);
    expect(ps[0].classes).toContain('text-mt-text3');
    expect(ps[0].dot).toContain('bg-mt-text3');
  });

  test('BEGIN is blue and pulsing', () => {
    const [begin] = pills('12c', { begin: true });
    expect(begin.label).toBe('BEGIN');
    expect(begin.active).toBe(true);
    expect(begin.classes).toContain('bg-blue-500/10 border-blue-500/40 text-blue-700');
    expect(begin.dot).toBe('w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse');
  });

  test('the date pill shows the actual date mode', () => {
    const [, dmy] = pills('12c', { dayFirst: true });
    expect(dmy).toMatchObject({ label: 'D.MY', active: true });
    expect(dmy.classes).toContain('bg-green-500/10 border-green-500/40 text-green-700');
    const [, mdy] = pills('12c', { dayFirst: false });
    expect(mdy).toMatchObject({ label: 'M.DY', active: false });
    expect(mdy.classes).toContain('bg-white border-mt-border text-mt-text3');
  });

  test('DP shows the decimals', () => {
    expect(pills('12c', { digits: 4 })[2].label).toBe('DP:4');
  });
});

describe('15C pills', () => {
  test('defaults: DEG (always lit), RUN, Complex dim', () => {
    const ps = pills('15c', { angle: 'deg', financial: null });
    expect(labels(ps)).toEqual(['DEG', 'RUN', 'Complex']);
    expect(ps[0].classes).toContain('bg-indigo-500/10 border-indigo-500/40 text-indigo-700');
    expect(ps[0].dot).toBe('w-1.5 h-1.5 rounded-full bg-indigo-500');
    expect(ps[1].active).toBe(false);
    expect(ps[2].active).toBe(false);
  });

  test('RAD and GRAD', () => {
    expect(pills('15c', { angle: 'rad' })[0].label).toBe('RAD');
    expect(pills('15c', { angle: 'grad' })[0].label).toBe('GRAD');
  });

  test('PRGM is orange while keying a program, RUN otherwise (also while running)', () => {
    const prgm = pills('15c', { programMode: 'program' })[1];
    expect(prgm).toMatchObject({ label: 'PRGM', active: true });
    expect(prgm.classes).toContain('bg-orange-500/10');
    expect(pills('15c', { programMode: 'running' })[1]).toMatchObject({ label: 'RUN', active: false });
  });

  test('Complex is teal in complex mode', () => {
    const c = pills('15c', { complex: true })[2];
    expect(c.active).toBe(true);
    expect(c.classes).toContain('bg-teal-500/10 border-teal-500/40 text-teal-700');
    expect(c.dot).toContain('bg-teal-500 animate-pulse');
  });
});

test('the row has its layout classes', () => {
  const html = renderToStaticMarkup(<ModePills model="12c" panel={null} />);
  expect(html).toMatch(/^<div class="mx-auto flex flex-wrap items-center justify-center gap-3 text-xs text-mt-text mb-4 sm:mb-5"/);
});

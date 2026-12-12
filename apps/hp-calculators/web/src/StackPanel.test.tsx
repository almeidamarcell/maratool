import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { PanelState } from './engine';
import { StackPanel } from './StackPanel';

const panel: PanelState = {
  x: 5, y: 4, z: 3, t: 2, financial: [10, 5, -1000, 0, 1234.5], begin: false, dayFirst: false, digits: 2, notation: 'fix',
  angle: null, user: false, complex: false, programMode: 'run', line: 0, entering: false,
};

const rows = (html: string) =>
  [...html.matchAll(/<div data-row="[^"]+" class="flex justify-between items-center py-1 border-b border-mt-border\/60 last:border-0 ([^"]+)"><span[^>]*>([^<]*)<\/span><span[^>]*>([^<]*)<\/span><\/div>/g)].map(
    ([, cls, label, value]) => ({ label, value, x: cls === 'text-mt-accent font-bold' }),
  );

test('12C: stack T, Z, Y, X (X highlighted, real T) and the financial registers', () => {
  const html = renderToStaticMarkup(<StackPanel model="12c" panel={panel} />);
  expect(rows(html)).toEqual([
    { label: 'T', value: '2.00', x: false },
    { label: 'Z', value: '3.00', x: false },
    { label: 'Y', value: '4.00', x: false },
    { label: 'X', value: '5.00', x: true },
    { label: 'n', value: '10.00', x: false },
    { label: 'i', value: '5.00', x: false },
    { label: 'PV', value: '-1,000.00', x: false },
    { label: 'PMT', value: '0.00', x: false },
    { label: 'FV', value: '1,234.50', x: false },
  ]);
  expect(html).toContain('>Stack (RPN)</p>');
  expect(html).toContain('>Financial</p>');
  expect(html).toContain('w-full bg-white border border-mt-border rounded-[10px] p-4 animate-fade-in');
});

test('15C: stack only, with its own heading', () => {
  const html = renderToStaticMarkup(<StackPanel model="15c" panel={{ ...panel, financial: null }} />);
  expect(rows(html).map((r) => r.label)).toEqual(['T', 'Z', 'Y', 'X']);
  expect(html).toContain('<h3 class="text-xs font-semibold text-mt-text3 uppercase tracking-wider mb-2">Stack (RPN)</h3>');
  expect(html).not.toContain('Financial');
});

test('before the engine is ready every row reads 0.00', () => {
  const html = renderToStaticMarkup(<StackPanel model="12c" panel={null} />);
  expect(rows(html).every((r) => r.value === '0.00')).toBe(true);
});

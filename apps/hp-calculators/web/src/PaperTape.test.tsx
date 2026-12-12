import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { PaperTape } from './PaperTape';

const render = (lines: string[]) => renderToStaticMarkup(<PaperTape lines={lines} onCopy={() => {}} onClear={() => {}} />);

test('empty tape', () => {
  expect(render([])).toContain('<div class="text-mt-text3 text-center italic mt-10 text-xs">No operations yet</div>');
});

test('lines, newest last, with COPY and CLR', () => {
  const html = render(['X: 1.00', 'X: 2.00']);
  expect(html).not.toContain('No operations yet');
  const lines = [...html.matchAll(/<div class="text-mt-text border-b border-mt-border\/60 pb-1 last:border-0 break-all whitespace-pre-wrap">([^<]*)<\/div>/g)].map((m) => m[1]);
  expect(lines).toEqual(['X: 1.00', 'X: 2.00']);
  expect(html).toMatch(/<button[^>]*title="Copy All"[^>]*>COPY<\/button>/);
  expect(html).toMatch(/<button[^>]*title="Clear History"[^>]*>CLR<\/button>/);
  expect(html).toContain('>Paper Tape</p>');
});

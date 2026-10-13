import { expect, test } from 'vitest';
import { modelForPath } from './pages';

test('routes', () => {
  expect(modelForPath('/hp12c')).toBe('12c');
  expect(modelForPath('/hp15c')).toBe('15c');
  expect(modelForPath('/hp15c/')).toBe('15c');
  expect(modelForPath('/hp15c/index.html')).toBe('15c');
  expect(modelForPath('/hp15c.html')).toBe('15c');
  expect(modelForPath('/')).toBe('12c');
  expect(modelForPath('/nope')).toBe('12c');
  expect(modelForPath('/hp-calculators/hp15c/')).toBe('15c');
  expect(modelForPath('/hp-calculators/hp12c/')).toBe('12c');
});

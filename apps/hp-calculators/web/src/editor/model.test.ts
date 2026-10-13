import { expect, test } from 'vitest';
import { modelFromEditorPath } from './model';

test('the model comes from the editor path', () => {
  expect(modelFromEditorPath('/editor/12c')).toBe('12c');
  expect(modelFromEditorPath('/editor/15c')).toBe('15c');
  expect(modelFromEditorPath('/editor/15c.html')).toBe('15c');
  expect(modelFromEditorPath('/editor/15c/')).toBe('15c');
  expect(modelFromEditorPath('/editor/16c')).toBe('12c');
});

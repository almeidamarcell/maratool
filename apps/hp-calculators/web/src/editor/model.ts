import type { Model } from '../keymap';

/** The model of an editor URL (`/editor/12c`, `/editor/15c.html`); 12C otherwise. */
export function modelFromEditorPath(pathname: string): Model {
  return /\/editor\/15c(\.html)?\/?$/.test(pathname) ? '15c' : '12c';
}

export const MODEL_TITLE: Record<Model, string> = { '12c': '12C', '15c': '15C' };

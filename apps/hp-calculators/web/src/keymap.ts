// Physical keyboard → calculator key code, per model.

export type Model = '12c' | '15c';

const COMMON: Record<string, number> = {
  '.': 48, ',': 48, '+': 40, '=': 40, '-': 30, '*': 20, x: 20, X: 20, '/': 10, ':': 10,
  Enter: 36, ' ': 36, f: 42, F: 42, g: 43, G: 43, s: 44, S: 44, r: 45, R: 45, o: 41, O: 41, w: 49, W: 49,
  y: 34, Y: 34, h: 16, H: 16, '[': 31,
};

const HP12C: Record<string, number> = {
  c: 35, C: 35, n: 11, N: 11, i: 12, I: 12, p: 13, P: 13, m: 14, M: 14, v: 15, V: 15,
  '#': 23, $: 24, '%': 25, '!': 21, '\\': 22, d: 33, D: 33, '(': 33, ']': 32,
  Backspace: 98, z: 98, Z: 98, e: 26, E: 26,
};

const HP15C: Record<string, number> = {
  u: 32, U: 32, t: 22, T: 22, i: 23, I: 23, j: 24, J: 24, k: 25, K: 25, n: 33, N: 33, '(': 33,
  a: 11, A: 11, b: 12, B: 12, c: 13, C: 13, d: 14, D: 14, e: 15, E: 15, p: 26, P: 26, '!': 14, '\\': 15,
  ']': 21, Backspace: 35, z: 35, Z: 35,
};

/** Key code for a `KeyboardEvent.key`, or null when the key does nothing. */
export function keyFor(model: Model, key: string): number | null {
  if (key.length === 1 && key >= '0' && key <= '9') return Number(key);
  const table = model === '12c' ? HP12C : HP15C;
  return table[key] ?? COMMON[key] ?? null;
}

const KEY_LABELS: Record<string, string> = { ' ': 'Space', Enter: 'Enter', Backspace: '⌫' };

/**
 * The physical keys that press each calculator key, for display: letters
 * once in capitals, named keys by name. Key codes without a key on the
 * keypad (the 12C's backspace) are included under their own code.
 */
export function shortcutsOf(model: Model): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const add = (code: number, key: string) => {
    const label = KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
    const list = out.get(code) ?? [];
    if (!list.includes(label)) list.push(label);
    out.set(code, list);
  };
  for (let d = 0; d <= 9; d++) add(d, String(d));
  const table = model === '12c' ? HP12C : HP15C;
  const keys = new Set([...Object.keys(table), ...Object.keys(COMMON)]);
  for (const key of keys) {
    const code = keyFor(model, key);
    if (code !== null) add(code, key);
  }
  return out;
}

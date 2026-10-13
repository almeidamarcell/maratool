// The calculator artwork as data: one layout file per model (in the repo's
// `layout/` folder) gives the geometry, labels, palette and font roles. The
// faceplate, the LCD, hit testing and the keypad hints all draw from it.
import layout12c from '../../layout/12c.json' with { type: 'json' };
import layout15c from '../../layout/15c.json' with { type: 'json' };
import type { Model } from './keymap';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoundRect extends Rect {
  radius: number;
}

export interface Gradient {
  /** Start and end of the gradient axis, as fractions of the filled shape's box. */
  from: [number, number];
  to: [number, number];
  stops: [number, string][];
}

export type Paint = string | Gradient;

export interface FontRole {
  family: string;
  size: number;
  weight: number;
  /** A palette entry. */
  color: string;
  letterSpacing?: number;
  lineHeight?: number;
  emboss?: { dy: number; color: string };
}

export interface Text {
  /** Label markup: `^{…}` raises, `_{…}` lowers. */
  text: string;
  role: string;
  /** Horizontal anchor (center unless `anchor` says otherwise) and baseline. */
  x: number;
  y: number;
  anchor?: 'start' | 'middle' | 'end';
  /** One character per line, `stack` apart. */
  stack?: number;
}

export interface Edge {
  color: string;
  width: number;
}

export interface KeyLayout {
  code: number;
  /** Accessible name. */
  name: string;
  row: number;
  col: number;
  rowSpan: number;
  style: 'standard' | 'f' | 'g';
  hit: Rect;
  cap: RoundRect;
  face: RoundRect;
  label: Text;
  f: Text | null;
  g: Text | null;
}

export interface Bracket extends Text {
  line: { x1: number; x2: number; y: number; tick: number; gap: [number, number]; width: number; color: string };
}

export interface Layout {
  model: Model;
  title: string;
  size: { width: number; height: number };
  palette: Record<string, Paint>;
  fonts: {
    families: Record<string, string[]>;
    script: { scale: number; superRise: number; subDrop: number };
    roles: Record<string, FontRole>;
  };
  body: RoundRect & { fill: string; edge: Edge };
  plate: RoundRect & {
    fill: string;
    edge: Edge;
    highlight: Edge;
    texture: { type: 'hairlines'; pitch: number; width: number; alphas: number[] };
  };
  brand: Text[];
  lcd: {
    frame: RoundRect & { fill: string };
    glass: RoundRect & { fill: string; edge: Edge };
    cells: Rect[];
    segments: { order: string[]; on: string; off: string; shapes: Record<string, [number, number][]> };
  };
  annunciators: { id: string; x: number; y: number; role: string }[];
  keyboard: {
    bezel: RoundRect & { fill: string; edge: Edge };
    grid: { x: number; y: number; cellWidth: number; cellHeight: number; rows: number; cols: number };
    cap: { shadow: { dy: number; color: string }; highlight: Edge };
  };
  keys: KeyLayout[];
  brackets: Bracket[];
}

export const LAYOUTS: Record<Model, Layout> = {
  '12c': layout12c as unknown as Layout,
  '15c': layout15c as unknown as Layout,
};

/** A font role's CSS font-family list. */
export function fontFamily(layout: Layout, role: FontRole): string {
  return layout.fonts.families[role.family].map((f) => (f.includes(' ') ? `"${f}"` : f)).join(', ');
}

export interface Run {
  text: string;
  shift: 'none' | 'super' | 'sub';
}

/** Splits label markup into runs of plain, raised and lowered text. */
export function parseLabel(text: string): Run[] {
  const runs: Run[] = [];
  const re = /([\^_])\{([^}]*)\}/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) runs.push({ text: text.slice(at, m.index), shift: 'none' });
    runs.push({ text: m[2], shift: m[1] === '^' ? 'super' : 'sub' });
    at = re.lastIndex;
  }
  if (at < text.length) runs.push({ text: text.slice(at), shift: 'none' });
  return runs;
}

/** The label as plain text (markup removed). */
export function plainLabel(text: string): string {
  return parseLabel(text)
    .map((r) => r.text)
    .join('');
}

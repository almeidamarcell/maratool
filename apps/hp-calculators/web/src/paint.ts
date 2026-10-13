// Turning palette names into SVG fill values.
import { useId } from 'react';
import type { Layout, Paint } from './layout';

/** A short prefix for the ids of one drawing's gradients. */
export function useArtId(): string {
  return `art${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

/** Fill value of a palette entry: a color, or a reference to its gradient. */
export function paint(layout: Layout, prefix: string, name: string): string {
  const p: Paint | undefined = layout.palette[name];
  if (p === undefined) return name;
  return typeof p === 'string' ? p : `url(#${prefix}-${name})`;
}

/** A palette entry as a CSS background. */
export function cssPaint(layout: Layout, name: string): string {
  const p = layout.palette[name];
  if (typeof p === 'string') return p;
  const angle = (Math.atan2(p.to[0] - p.from[0], -(p.to[1] - p.from[1])) * 180) / Math.PI;
  return `linear-gradient(${angle}deg, ${p.stops.map(([o, c]) => `${c} ${o * 100}%`).join(', ')})`;
}

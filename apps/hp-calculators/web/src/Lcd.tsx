import type { Model } from './keymap';
import { LAYOUTS } from './layout';

/**
 * The LCD's digit cells: seven segments, the decimal point and the comma
 * tail, lit by the engine's `cells` bitmasks (bit order a, b, c, d, e, f, g, p, t).
 */
export function Lcd({ model, cells, text }: { model: Model; cells: number[]; text: string }) {
  const { size, lcd, palette } = LAYOUTS[model];
  const on = palette[lcd.segments.on] as string;
  const off = palette[lcd.segments.off] as string;
  return (
    <svg
      data-testid="lcd"
      data-text={text}
      aria-label={text.trim()}
      role="img"
      viewBox={`0 0 ${size.width} ${size.height}`}
      className="absolute inset-0 z-[1] h-full w-full"
    >
      {lcd.cells.map((cell, i) => (
        <g key={i} transform={`translate(${cell.x} ${cell.y})`}>
          {lcd.segments.order.map((s, bit) => (
            <polygon
              key={s}
              data-segment={s}
              points={lcd.segments.shapes[s].map((p) => p.join(',')).join(' ')}
              fill={cells[i] & (1 << bit) ? on : off}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

// Drawing the calculator from its layout: paints, labels, keys and the body.
import { memo, type ReactNode } from 'react';
import { fontFamily, parseLabel, type Layout, type KeyLayout, type RoundRect, type Text } from './layout';
import { paint, useArtId } from './paint';

/** The palette's gradients, for one drawing. */
export function PaletteDefs({ layout, prefix }: { layout: Layout; prefix: string }) {
  return (
    <defs>
      {Object.entries(layout.palette).map(([name, p]) =>
        typeof p === 'string' ? null : (
          <linearGradient key={name} id={`${prefix}-${name}`} x1={p.from[0]} y1={p.from[1]} x2={p.to[0]} y2={p.to[1]}>
            {p.stops.map(([offset, color]) => (
              <stop key={offset} offset={offset} stopColor={color} />
            ))}
          </linearGradient>
        ),
      )}
    </defs>
  );
}

function Rounded({ box, fill, ...rest }: { box: RoundRect; fill: string } & Omit<React.SVGProps<SVGRectElement>, 'fill'>) {
  return <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={box.radius} fill={fill} {...rest} />;
}

/** The runs of a label as tspans: raised and lowered parts smaller. */
function runs(layout: Layout, text: string, size: number): ReactNode[] {
  const { scale, superRise, subDrop } = layout.fonts.script;
  const out: ReactNode[] = [];
  let offset = 0;
  let previous: { shift: string; text: string } | null = null;
  parseLabel(text).forEach((run, i) => {
    const target = run.shift === 'super' ? -superRise * size : run.shift === 'sub' ? subDrop * size : 0;
    const dy = target - offset;
    offset = target;
    // A raised part right after a lowered one stacks above it.
    const dx = run.shift === 'super' && previous?.shift === 'sub' ? -[...previous.text].length * size * scale * 0.56 : undefined;
    out.push(
      <tspan key={i} dy={dy || undefined} dx={dx} fontSize={run.shift === 'none' ? undefined : size * scale}>
        {run.text}
      </tspan>,
    );
    previous = run;
  });
  return out;
}

/** A text of the layout, in its font role. */
export function LayoutText({ layout, prefix, t, dy = 0 }: { layout: Layout; prefix: string; t: Text; dy?: number }) {
  const role = layout.fonts.roles[t.role];
  const common = {
    fontFamily: fontFamily(layout, role),
    fontSize: role.size,
    fontWeight: role.weight,
    letterSpacing: role.letterSpacing,
    textAnchor: t.anchor ?? 'middle',
  } as const;
  if (t.stack) {
    return (
      <g fill={paint(layout, prefix, role.color)} {...common}>
        {[...t.text].map((ch, i) => (
          <text key={i} x={t.x} y={t.y + dy + i * t.stack!}>
            {ch}
          </text>
        ))}
      </g>
    );
  }
  const body = runs(layout, t.text, role.size);
  return (
    <>
      {role.emboss && (
        <text x={t.x} y={t.y + dy + role.emboss.dy} fill={role.emboss.color} {...common}>
          {body}
        </text>
      )}
      <text x={t.x} y={t.y + dy} fill={paint(layout, prefix, role.color)} {...common}>
        {body}
      </text>
    </>
  );
}

const STYLE_PAINTS = {
  standard: ['keyFace', 'keySkirt'],
  f: ['fKeyFace', 'fKeySkirt'],
  g: ['gKeyFace', 'gKeySkirt'],
} as const;

function Key({ layout, prefix, k, pressed, active }: { layout: Layout; prefix: string; k: KeyLayout; pressed: boolean; active: boolean }) {
  const { shadow, highlight } = layout.keyboard.cap;
  const [face, skirt] = STYLE_PAINTS[k.style];
  const press = pressed ? 1 : 0;
  return (
    <g data-key={k.code}>
      {k.f && <LayoutText layout={layout} prefix={prefix} t={k.f} />}
      <Rounded box={{ ...k.cap, y: k.cap.y + shadow.dy }} fill={paint(layout, prefix, shadow.color)} />
      <g transform={press ? `translate(0 ${press})` : undefined}>
        <Rounded box={k.cap} fill={paint(layout, prefix, skirt)} />
        <Rounded box={k.face} fill={paint(layout, prefix, face)} />
        <line
          x1={k.face.x + k.face.radius}
          x2={k.face.x + k.face.width - k.face.radius}
          y1={k.face.y + highlight.width / 2}
          y2={k.face.y + highlight.width / 2}
          stroke={paint(layout, prefix, highlight.color)}
          strokeWidth={highlight.width}
          strokeLinecap="round"
        />
        <LayoutText layout={layout} prefix={prefix} t={k.label} />
        {k.g && <LayoutText layout={layout} prefix={prefix} t={k.g} />}
        {pressed && <Rounded box={k.cap} fill={paint(layout, prefix, 'pressed')} />}
      </g>
      {active && (
        <Rounded
          box={{ x: k.cap.x - 1.5, y: k.cap.y - 1.5, width: k.cap.width + 3, height: k.cap.height + 3 + shadow.dy, radius: k.cap.radius + 1.5 }}
          fill="none"
          stroke={paint(layout, prefix, 'active')}
          strokeWidth={1.5}
        />
      )}
    </g>
  );
}

/** Every key with its labels, and the bracketed groups of f labels. */
export function Keys({ layout, prefix, pressed = null, active = null }: { layout: Layout; prefix: string; pressed?: number | null; active?: number | null }) {
  return (
    <g>
      {layout.brackets.map((b) => {
        const { line } = b;
        const stroke = paint(layout, prefix, line.color);
        return (
          <g key={b.text} fill="none" stroke={stroke} strokeWidth={line.width}>
            <polyline points={`${line.x1},${line.y + line.tick} ${line.x1},${line.y} ${line.gap[0]},${line.y}`} />
            <polyline points={`${line.gap[1]},${line.y} ${line.x2},${line.y} ${line.x2},${line.y + line.tick}`} />
            <g stroke="none">
              <LayoutText layout={layout} prefix={prefix} t={b} />
            </g>
          </g>
        );
      })}
      {layout.keys.map((k) => (
        <Key key={k.code} layout={layout} prefix={prefix} k={k} pressed={k.code === pressed} active={k.code === active} />
      ))}
    </g>
  );
}

function Plate({ layout, prefix }: { layout: Layout; prefix: string }) {
  const { plate } = layout;
  const lines: ReactNode[] = [];
  const { pitch, width, alphas } = plate.texture;
  const n = Math.floor(plate.height / pitch);
  for (let i = 0; i < n; i++) {
    const a = alphas[i % alphas.length];
    const y = plate.y + (i + 0.5) * pitch;
    lines.push(
      <line key={i} x1={plate.x} x2={plate.x + plate.width} y1={y} y2={y} stroke={a > 0 ? '#fff' : '#000'} strokeOpacity={Math.abs(a)} strokeWidth={width} />,
    );
  }
  return (
    <g>
      <clipPath id={`${prefix}-plate-clip`}>
        <Rounded box={plate} fill="#000" />
      </clipPath>
      <Rounded box={plate} fill={paint(layout, prefix, plate.fill)} />
      <g clipPath={`url(#${prefix}-plate-clip)`}>{lines}</g>
      <line
        x1={plate.x + plate.radius}
        x2={plate.x + plate.width - plate.radius}
        y1={plate.y + plate.highlight.width / 2}
        y2={plate.y + plate.highlight.width / 2}
        stroke={paint(layout, prefix, plate.highlight.color)}
        strokeWidth={plate.highlight.width}
      />
      <Rounded box={plate} fill="none" stroke={paint(layout, prefix, plate.edge.color)} strokeWidth={plate.edge.width} />
    </g>
  );
}

/** The whole faceplate without the LCD contents. */
export const FaceArt = memo(function FaceArt({ layout, pressed }: { layout: Layout; pressed: number | null }) {
  const prefix = useArtId();
  const { body, lcd, keyboard, size } = layout;
  const half = body.edge.width / 2;
  return (
    <svg
      data-testid="faceplate"
      data-model={layout.model}
      aria-hidden="true"
      viewBox={`0 0 ${size.width} ${size.height}`}
      width={size.width}
      height={size.height}
      className="absolute inset-0 h-full w-full"
    >
      <PaletteDefs layout={layout} prefix={prefix} />
      <Rounded box={body} fill={paint(layout, prefix, body.fill)} />
      <Rounded
        box={{ x: body.x + half, y: body.y + half, width: body.width - body.edge.width, height: body.height - body.edge.width, radius: body.radius - half }}
        fill="none"
        stroke={paint(layout, prefix, body.edge.color)}
        strokeWidth={body.edge.width}
      />
      <Plate layout={layout} prefix={prefix} />
      {layout.brand.map((t) => (
        <LayoutText key={t.text} layout={layout} prefix={prefix} t={t} />
      ))}
      <Rounded box={lcd.frame} fill={paint(layout, prefix, lcd.frame.fill)} />
      <Rounded
        box={lcd.glass}
        fill={paint(layout, prefix, lcd.glass.fill)}
        stroke={paint(layout, prefix, lcd.glass.edge.color)}
        strokeWidth={lcd.glass.edge.width}
      />
      <Rounded
        box={keyboard.bezel}
        fill={paint(layout, prefix, keyboard.bezel.fill)}
        stroke={paint(layout, prefix, keyboard.bezel.edge.color)}
        strokeWidth={keyboard.bezel.edge.width}
      />
      <Keys layout={layout} prefix={prefix} pressed={pressed} />
    </svg>
  );
});

import type { PanelState } from './engine';
import type { Model } from './keymap';

const PILL = 'flex items-center gap-1.5 px-3 py-1.5 rounded-full border transition-all';
const DIM = 'bg-white border-mt-border text-mt-text3';
const DOT = 'w-1.5 h-1.5 rounded-full';

const COLORS = {
  blue: ['bg-blue-500/10 border-blue-500/40 text-blue-700', 'bg-blue-500'],
  green: ['bg-green-500/10 border-green-500/40 text-green-700', 'bg-green-500'],
  indigo: ['bg-indigo-500/10 border-indigo-500/40 text-indigo-700', 'bg-indigo-500'],
  orange: ['bg-orange-500/10 border-orange-500/40 text-orange-700', 'bg-orange-500'],
  teal: ['bg-teal-500/10 border-teal-500/40 text-teal-700', 'bg-teal-500'],
} as const;

function Pill({
  name,
  active,
  color,
  pulse = true,
  label,
}: {
  name: string;
  active: boolean;
  color: keyof typeof COLORS;
  pulse?: boolean;
  label: string;
}) {
  const [on, dot] = COLORS[color];
  return (
    <div data-pill={name} data-active={active} className={`${PILL} ${active ? on : DIM}`}>
      <div className={`${DOT} ${active ? `${dot}${pulse ? ' animate-pulse' : ''}` : 'bg-mt-text3'}`}></div>
      <span className="font-mono font-bold">{label}</span>
    </div>
  );
}

const ANGLE = { deg: 'DEG', rad: 'RAD', grad: 'GRAD' } as const;

/** Mode indicators above the calculator. */
export function ModePills({ model, panel }: { model: Model; panel: PanelState | null }) {
  return (
    <div className="mx-auto flex flex-wrap items-center justify-center gap-3 text-xs text-mt-text mb-4 sm:mb-5">
      {model === '12c' ? (
        <>
          <Pill name="begin" active={!!panel?.begin} color="blue" label={panel?.begin ? 'BEGIN' : 'END'} />
          <Pill name="date" active={!!panel?.dayFirst} color="green" label={panel?.dayFirst ? 'D.MY' : 'M.DY'} />
          <div data-pill="decimals" data-active="false" className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border bg-white border-mt-border text-mt-text">
            <span className="font-mono text-mt-text3">DP:</span>
            <span className="font-mono font-bold">{panel?.digits ?? 2}</span>
          </div>
        </>
      ) : (
        <>
          <Pill name="angle" active color="indigo" pulse={false} label={ANGLE[panel?.angle ?? 'deg']} />
          <Pill
            name="program"
            active={panel?.programMode === 'program'}
            color="orange"
            label={panel?.programMode === 'program' ? 'PRGM' : 'RUN'}
          />
          <Pill name="complex" active={!!panel?.complex} color="teal" label="Complex" />
        </>
      )}
    </div>
  );
}

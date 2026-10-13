import type { PanelState } from './engine';
import { formatValue } from './format';
import type { Model } from './keymap';

const TITLE = 'text-xs font-semibold text-mt-text3 uppercase tracking-wider';

function Row({ label, value, highlight = false }: { label: string; value: number | null; highlight?: boolean }) {
  return (
    <div
      data-row={label}
      className={`flex justify-between items-center py-1 border-b border-mt-border/60 last:border-0 ${
        highlight ? 'text-mt-accent font-bold' : 'text-mt-text'
      }`}
    >
      <span className="font-mono text-xs opacity-70">{label}</span>
      <span className="font-mono text-sm tracking-wider">{formatValue(value)}</span>
    </div>
  );
}

const FINANCIAL = ['n', 'i', 'PV', 'PMT', 'FV'];

/** Stack rows T, Z, Y, X; the 12C adds the financial registers. */
export function StackPanel({ model, panel }: { model: Model; panel: PanelState | null }) {
  const stack = (
    <>
      <Row label="T" value={panel?.t ?? 0} />
      <Row label="Z" value={panel?.z ?? 0} />
      <Row label="Y" value={panel?.y ?? 0} />
      <Row label="X" value={panel?.x ?? 0} highlight />
    </>
  );
  if (model === '15c') {
    return (
      <div className="bg-white border border-mt-border rounded-[10px] p-4">
        <div className="mb-4">
          <h3 className={`${TITLE} mb-2`}>Stack (RPN)</h3>
          <div className="flex flex-col gap-1">{stack}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="w-full bg-white border border-mt-border rounded-[10px] p-4 animate-fade-in">
      <div className="mb-6">
        <p className={`${TITLE} mb-3 border-b border-mt-border pb-1`}>Stack (RPN)</p>
        <div className="flex flex-col gap-0.5">{stack}</div>
      </div>
      <div>
        <p className={`${TITLE} mb-3 border-b border-mt-border pb-1`}>Financial</p>
        <div className="flex flex-col gap-0.5">
          {FINANCIAL.map((label, i) => (
            <Row key={label} label={label} value={panel?.financial?.[i] ?? 0} />
          ))}
        </div>
      </div>
    </div>
  );
}

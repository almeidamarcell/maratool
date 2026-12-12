// The hint panels shown while a program cell is being edited: matching
// opcodes or mnemonics (click one to store it), and the keypad, where
// hovering a key lists what it stores in a program.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keys, PaletteDefs } from '../art';
import { paint, useArtId } from '../paint';
import type { OpcodeTable } from '../engine';
import type { Model } from '../keymap';
import { LAYOUTS } from '../layout';
import type { Focused } from './ProgramTable';
import { filterHints, flowKeys, hoverLines, keyAt } from './hints';

const HOVER_DELAY_MS = 333;

export function HintTable({
  table,
  focused,
  onPick,
}: {
  table: OpcodeTable;
  focused: Focused;
  /** The opcode and mnemonic of a clicked row, for the focused line. */
  onPick: (opcode: string, mnemonic: string) => void;
}) {
  const rows = filterHints(table, focused.column, focused.text);
  return (
    <div className="dbgctable dbgchints" id="dbgchints">
      <table className="dbgtable dbghints" id="dbghints" aria-label="Matching steps">
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td>(none)</td>
              <td>(none)</td>
            </tr>
          ) : (
            rows.map(([a, b]) => {
              const [opcode, mnemonic] = focused.column === 'opcode' ? [a, b] : [b, a];
              return (
                <tr
                  key={`${a}|${b}`}
                  className="hintrow"
                  // Keep the focus in the cell being edited.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(opcode, mnemonic)}
                >
                  <td>{a}</td>
                  <td>{b}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export function KeypadHints({ model, table }: { model: Model; table: OpcodeTable }) {
  const flows = useMemo(() => flowKeys(table), [table]);
  const [key, setKey] = useState<string | null>(null);
  const timer = useRef(0);
  const prefix = useArtId();
  const layout = LAYOUTS[model];
  const { grid } = layout.keyboard;
  const width = grid.cols * grid.cellWidth;
  const height = grid.rows * grid.cellHeight;
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const hover = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = keyAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setKey(at), HOVER_DELAY_MS);
  };
  const leave = () => {
    window.clearTimeout(timer.current);
  };

  const lines = key ? hoverLines(table, flows, key, model) : [];
  return (
    <div className="dbgkhints" id="dbgkhints">
      <svg
        id="hintimg"
        role="img"
        aria-label="Keypad: hover a key to see what it stores in a program"
        viewBox={`${grid.x} ${grid.y} ${width} ${height}`}
        onMouseMove={hover}
        onMouseLeave={leave}
      >
        <PaletteDefs layout={layout} prefix={prefix} />
        <rect x={grid.x} y={grid.y} width={width} height={height} rx={6} fill={paint(layout, prefix, layout.keyboard.bezel.fill)} />
        <Keys layout={layout} prefix={prefix} active={key === null ? null : Number(key)} />
      </svg>
      <div className="dbgkhint_text" id="dbgkhint_text" data-testid="key-hint" aria-live="polite">
        {key && (
          <>
            <div>Key {key}</div>
            <br />
            {lines.map(([opcode, mnemonic]) => (
              <div key={opcode} className="keyhintline">
                <span className="keyhintop">{opcode}</span>
                <span>{mnemonic}</span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

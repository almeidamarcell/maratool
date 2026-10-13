// Column 2: Run/Stop, Step, Help and the hints switch, then the line
// pointer, status and registers.
import type { RegisterView } from '../engine';
import type { Model } from '../keymap';
import type { EditorProgram } from './channel';
import { registerRows, type Controls } from './editing';

interface Props {
  model: Model;
  program: EditorProgram | null;
  registers: RegisterView | null;
  controls: Controls;
  showHints: boolean;
  hidden: boolean;
  onRun: () => void;
  onStep: () => void;
  onHelp: () => void;
  onShowHints: (on: boolean) => void;
}

export function Registers({ model, program, registers, controls, showHints, hidden, onRun, onStep, onHelp, onShowHints }: Props) {
  const rows = registerRows(model, registers, program);
  return (
    <>
      <div className="editorctrl" id="editorctrl" hidden={hidden}>
        <div>
          <button type="button" id="cmd_run" disabled={!controls.run} onClick={onRun}>
            Run/Stop
          </button>
          <button type="button" id="cmd_sst" disabled={!controls.step} onClick={onStep} aria-label="Step">
            &nbsp; Step &nbsp;
          </button>
          <button type="button" id="cmd_help" onClick={onHelp}>
            Help
          </button>
        </div>
        <div>
          <label className="show_hints">
            <input type="checkbox" id="show_hints" checked={showHints} onChange={(e) => onShowHints(e.target.checked)} />
            <span>Show hints for opcodes</span>
          </label>
        </div>
      </div>
      <div className="dbgctable dbgcstack" id="dbgcstack" hidden={hidden}>
        <table className="dbgtable dbgstack">
          <tbody>
            {rows.map(([label, value], i) => (
              <tr key={i}>
                <td>{label || ' '}</td>
                <td>
                  <span>{value || ' '}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

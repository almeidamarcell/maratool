// Column 3: the storage registers, with the statistics registers labelled
// and, on the 12C, the cash-flow counts Nj.
import type { RegisterView } from '../engine';
import type { Model } from '../keymap';
import { memoryRows } from './editing';

export function Memory({ model, registers, hidden }: { model: Model; registers: RegisterView | null; hidden: boolean }) {
  const rows = memoryRows(model, registers);
  const fin = model === '12c';
  return (
    <div className="dbgctable dbgcmemory" id="dbgcmemory" hidden={hidden}>
      <table className="dbgtable dbgmemory" id="dbgmemorytable">
        <tbody>
          {rows.length > 0 && (
            <tr>
              <th>&nbsp;</th>
              <th>&nbsp;</th>
              <th>{fin ? 'Memory | CFj' : 'Memory'}</th>
              {fin && <th>Nj</th>}
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.index}>
              <td>{r.label}</td>
              <td>{r.index}</td>
              <td>
                <span>{r.value}</span>
              </td>
              {r.nj !== null && (
                <td>
                  <span>{r.nj}</span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

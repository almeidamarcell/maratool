// Column 1: the program listing. Every line has an opcode cell and a
// mnemonic cell (either can be typed into), and insert/delete buttons; a
// click on the line number moves the calculator's line pointer there.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Model } from '../keymap';
import type { EditorProgram } from './channel';
import { blurPoke, isOpcode, lineLabel, mnemonicOpcode, scrollTarget, showsLine, type Column, type TableIndex } from './editing';

export interface Focused {
  column: Column;
  addr: number;
  text: string;
}

interface Props {
  model: Model;
  program: EditorProgram | null;
  index: TableIndex | null;
  editable: boolean;
  onPoke: (addr: number, opcode: string) => void;
  onSetIp: (addr: number) => void;
  onInsert: (addr: number) => void;
  onDelete: (addr: number) => void;
  /** The cell being typed in (null when none), for the hints. */
  onFocusChange: (focused: Focused | null) => void;
  /** A step picked from the hints for the cell being edited. */
  picked?: (Focused & { n: number }) | null;
}

const cellId = (column: Column, addr: number) => `${column === 'opcode' ? 'ramop' : 'rammn'}${addr}`;

export function ProgramTable({ model, program, index, editable, onPoke, onSetIp, onInsert, onDelete, onFocusChange, picked }: Props) {
  const [draft, setDraft] = useState<Focused | null>(null);

  // A step picked from the hints replaces what is typed in that cell.
  useEffect(() => {
    if (!picked) return;
    setDraft((d) => (d && d.column === picked.column && d.addr === picked.addr ? { ...d, text: picked.text } : d));
  }, [picked]);
  const scroller = useRef<HTMLDivElement>(null);
  const lines = program?.lines ?? [];
  const size = program?.size ?? 1;
  const ip = program?.ip ?? 0;

  // Keep the line pointer in view.
  useEffect(() => {
    const view = scroller.current;
    const row = view?.querySelector<HTMLElement>(`tr[data-line="${ip}"]`);
    const top = view?.querySelector<HTMLElement>('tr[data-line="0"]');
    if (!view || !row || !top) return;
    const target = scrollTarget(row.offsetTop - top.offsetTop, view.scrollTop, view.offsetHeight);
    if (target !== null) view.scrollTop = target;
  }, [ip, lines.length]);

  const shown = (column: Column, addr: number) => {
    // A cell keeps what is typed in it while it has the focus (cells lose
    // it when the calculator makes the listing read-only).
    if (editable && draft && draft.column === column && draft.addr === addr) return draft.text;
    if (!showsLine(model, addr, size)) return '';
    return lines[addr]?.[column === 'opcode' ? 0 : 1] ?? '';
  };

  const valid = (column: Column, text: string) =>
    !index || (column === 'opcode' ? isOpcode(index, text) : mnemonicOpcode(index, text) !== null);

  const edit = (next: Focused | null) => {
    setDraft(next);
    onFocusChange(next);
  };

  const leave = (column: Column, addr: number) => {
    const text = draft && draft.column === column && draft.addr === addr ? draft.text : shown(column, addr);
    edit(null);
    if (!index) return;
    const opcode = blurPoke(model, index, column, text, addr, size);
    if (opcode !== null) onPoke(addr, opcode);
  };

  const move = (e: KeyboardEvent<HTMLInputElement>, column: Column, addr: number) => {
    const last = lines.length - 1;
    let to: number | null = null;
    if (e.key === 'Enter') to = addr < last ? addr + 1 : addr;
    else if (e.key === 'ArrowDown' && addr < last) to = addr + 1;
    else if (e.key === 'ArrowUp' && addr > 1) to = addr - 1;
    if (to === null) return;
    e.preventDefault();
    document.getElementById(cellId(column, to))?.focus();
  };

  const cell = (column: Column, addr: number) => {
    const text = shown(column, addr);
    const editing = editable && draft?.column === column && draft.addr === addr;
    const bad = editing && !valid(column, text);
    return (
      <input
        id={cellId(column, addr)}
        className={`${column === 'opcode' ? 'ramopcode' : 'rammnemonic'}${bad ? ' badvalue' : ''}`}
        aria-label={`${column === 'opcode' ? 'Opcode' : 'Mnemonic'} ${lineLabel(addr)}`}
        spellCheck={false}
        autoComplete="off"
        disabled={!editable}
        value={text}
        onFocus={() => edit({ column, addr, text })}
        onChange={(e) => edit({ column, addr, text: e.target.value })}
        onBlur={() => leave(column, addr)}
        onKeyDown={(e) => move(e, column, addr)}
      />
    );
  };

  return (
    <div className="editorctable" id="editorctable" ref={scroller}>
      <table className="editortable" id="ramtable" aria-label="Program">
        <tbody>
          {lines.map((_, addr) => (
            <tr key={addr} id={`ramtr${addr}`} data-line={addr} className={addr === ip ? 'instruction_highlight' : undefined}>
              <td className="addr" onClick={() => editable && onSetIp(addr)}>
                {lineLabel(addr)}
              </td>
              {addr === 0 ? (
                <>
                  <td>
                    <span>Opcode</span>
                  </td>
                  <td>
                    <span>Mnemonic</span>
                  </td>
                  <td />
                </>
              ) : (
                <>
                  <td>{cell('opcode', addr)}</td>
                  <td>{cell('mnemonic', addr)}</td>
                  <td>
                    <button type="button" className="cmd_ins" disabled={!editable} aria-label={`Insert a line at ${lineLabel(addr)}`} onClick={() => onInsert(addr)}>
                      +
                    </button>
                    <span>&nbsp;&nbsp;</span>
                    <button type="button" className="cmd_del" disabled={!editable} aria-label={`Delete line ${lineLabel(addr)}`} onClick={() => onDelete(addr)}>
                      &minus;
                    </button>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

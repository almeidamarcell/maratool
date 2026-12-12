import { keysOf } from './keyNames';
import { shortcutsOf, type Model } from './keymap';
import { LAYOUTS, parseLabel } from './layout';
import { cssPaint } from './paint';

const TITLE: Record<Model, string> = {
  '12c': 'Keyboard Shortcuts Map (HP12C Financial)',
  '15c': 'Keyboard Shortcuts Map (HP15C Scientific)',
};

/** Label markup as HTML. */
function Label({ text }: { text: string }) {
  return (
    <>
      {parseLabel(text).map((run, i) =>
        run.shift === 'super' ? <sup key={i}>{run.text}</sup> : run.shift === 'sub' ? <sub key={i}>{run.text}</sub> : <span key={i}>{run.text}</span>,
      )}
    </>
  );
}

const CAP_PAINTS = {
  standard: ['keyFace', 'keyLabel'],
  f: ['fKeyFace', 'fKeyLabel'],
  g: ['gKeyFace', 'gKeyLabel'],
} as const;

function Keyboard({ model }: { model: Model }) {
  const shortcuts = shortcutsOf(model);
  const layout = LAYOUTS[model];
  const backspace = shortcuts.get(98);
  return (
    <figure aria-label={TITLE[model]} className="m-0">
      <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-10 sm:gap-1">
        {keysOf(model).map((k) => {
          const art = layout.keys.find((a) => a.code === k.code)!;
          const keys = shortcuts.get(k.code) ?? [];
          const [face, label] = CAP_PAINTS[art.style];
          return (
            <li
              key={k.code}
              data-key={k.code}
              className="flex items-center gap-2 rounded-md border border-mt-border bg-white p-1.5 sm:flex-col sm:items-stretch sm:gap-1 sm:p-1 sm:[grid-column:var(--col)] sm:[grid-row:var(--row)]"
              style={{ '--col': k.col + 1, '--row': `${k.row + 1} / span ${k.rowSpan}` } as React.CSSProperties}
            >
              <span className="sr-only">{k.name}:</span>
              <span
                aria-hidden="true"
                style={{ background: cssPaint(layout, face), color: cssPaint(layout, label) }}
                className={`flex h-8 w-14 shrink-0 items-center justify-center rounded-[4px] text-[13px] font-semibold leading-none shadow-[0_1.5px_0_rgba(0,0,0,0.45)] sm:w-auto [&_sub]:text-[0.65em] [&_sup]:text-[0.65em] ${k.rowSpan > 1 ? 'sm:h-auto sm:grow' : ''}`}
              >
                {k.rowSpan > 1 ? <span className="sm:[writing-mode:vertical-lr] sm:[text-orientation:upright] sm:tracking-[-0.1em]">ENTER</span> : <Label text={art.label.text} />}
              </span>
              <span className="flex flex-wrap gap-1 sm:justify-center">
                {keys.length === 0 ? (
                  <span className="text-[11px] text-mt-text3" aria-label="none">–</span>
                ) : (
                  keys.map((key) => (
                    <kbd key={key} className="rounded border border-mt-border bg-mt-soft px-1 font-mono text-[11px] leading-4 text-mt-text">
                      {key}
                    </kbd>
                  ))
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {backspace && (
        <figcaption className="mt-3 text-xs text-mt-text2">
          {backspace.map((key) => (
            <kbd key={key} className="mr-1 rounded border border-mt-border bg-mt-soft px-1 font-mono text-[11px] leading-4 text-mt-text">
              {key}
            </kbd>
          ))}
          deletes the last digit typed (<span style={{ color: cssPaint(layout, 'gLabel') }}>g ←</span>).
        </figcaption>
      )}
    </figure>
  );
}

/** The keyboard-shortcut legend, closed by default. */
export function ShortcutsMap({ model }: { model: Model }) {
  return (
    <div className="mt-8 w-full max-w-[600px] mx-auto">
      <details className="group bg-white rounded-[10px] border border-mt-border overflow-hidden">
        <summary className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-mt-hover transition-colors select-none">
          <span className="font-medium text-sm text-mt-text flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                clipRule="evenodd"
              />
            </svg>
            <span className="whitespace-nowrap">Keyboard Shortcuts</span>
            <span className="text-mt-text3 text-xs hidden sm:inline-block ml-1 font-normal pr-2">(Click calculator to activate)</span>
          </span>
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-4 w-4 text-mt-text3 transition-transform group-open:rotate-180"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
              clipRule="evenodd"
            />
          </svg>
        </summary>
        <div className="px-4 py-4 border-t border-mt-border text-sm text-mt-text">
          <Keyboard model={model} />
        </div>
      </details>
    </div>
  );
}

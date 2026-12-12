import { useRef } from 'react';
import type { Model } from './keymap';

interface Props {
  model: Model;
  onShare: () => void;
  onSave: () => void;
  onLoad: (file: File) => void;
  /** Opens the program editor window; no button when undefined. */
  onEditor?: () => void;
}

// Below 520 px the labels drop the word "memory" (still read by screen
// readers) and "Program editor" becomes "Editor", so the buttons fit side by
// side.
const BUTTON =
  'flex-1 min-w-0 px-2 min-[520px]:px-3 py-3 sm:py-2 btn-glass font-medium rounded-lg flex justify-center items-center gap-1.5 text-sm sm:text-xs whitespace-nowrap';
// Icons keep their size; on the narrowest screens they give way to the labels.
const ICON = 'h-3.5 w-3.5 shrink-0 max-[379px]:hidden';
const MEMORY = <span className="sr-only min-[520px]:not-sr-only"> memory</span>;

/** Share memory, Save memory and Load memory. */
export function MemoryButtons({ model, onShare, onSave, onLoad, onEditor }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className={`flex justify-between gap-2 ${model === '12c' ? 'mt-8' : 'mt-6'} w-full max-w-[600px] mx-auto flex-nowrap`}>
      <button type="button" onClick={onShare} className={BUTTON} style={{ touchAction: 'manipulation' }}>
        <svg xmlns="http://www.w3.org/2000/svg" className={ICON} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M15 8a3 3 0 10-2.977-2.63l-4.94 2.47a3 3 0 100 4.319l4.94 2.47a3 3 0 10.895-1.789l-4.94-2.47a3.027 3.027 0 000-.74l4.94-2.47C13.456 7.68 14.19 8 15 8z" />
        </svg>
        <span>
          Share
          {MEMORY}
        </span>
      </button>
      <button type="button" onClick={onSave} className={BUTTON} style={{ touchAction: 'manipulation' }}>
        <svg xmlns="http://www.w3.org/2000/svg" className={ICON} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M7.707 10.293a1 1 0 10-1.414 1.414l3 3a1 1 0 001.414 0l3-3a1 1 0 00-1.414-1.414L11 11.586V6h5a2 2 0 012 2v7a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2h5v5.586l-1.293-1.293zM9 4a1 1 0 012 0v2H9V4z" />
        </svg>
        <span>
          Save
          {MEMORY}
        </span>
      </button>
      <button type="button" onClick={() => picker.current?.click()} className={BUTTON} style={{ touchAction: 'manipulation' }}>
        <svg xmlns="http://www.w3.org/2000/svg" className={ICON} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path
            fillRule="evenodd"
            d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zM6.293 6.707a1 1 0 010-1.414l3-3a1 1 0 011.414 0l3 3a1 1 0 01-1.414 1.414L11 5.414V13a1 1 0 11-2 0V5.414L7.707 6.707a1 1 0 01-1.414 0z"
            clipRule="evenodd"
          />
        </svg>
        <span>
          Load
          {MEMORY}
        </span>
      </button>
      {onEditor && (
        <button type="button" onClick={onEditor} className={BUTTON} style={{ touchAction: 'manipulation' }} aria-label="Program editor">
          <svg xmlns="http://www.w3.org/2000/svg" className={ICON} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M4 5a2 2 0 012-2h4.172a2 2 0 011.414.586l1.828 1.828A2 2 0 0014.828 6H18a2 2 0 012 2v3h-2V8h-3.172a2 2 0 01-1.414-.586l-1.828-1.828A2 2 0 0010.172 5H6v14h6v2H6a2 2 0 01-2-2V5z" />
            <path d="M14 13a1 1 0 011-1h7a1 1 0 011 1v7a1 1 0 01-1 1h-7a1 1 0 01-1-1v-7zm2 1v5h5v-5h-5z" />
          </svg>
          <span aria-hidden="true" className="min-[520px]:hidden">
            Editor
          </span>
          <span aria-hidden="true" className="hidden min-[520px]:inline">
            Program editor
          </span>
        </button>
      )}
      <input
        ref={picker}
        type="file"
        accept=".txt"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        data-testid="load-memory-input"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) onLoad(file);
        }}
      />
    </div>
  );
}

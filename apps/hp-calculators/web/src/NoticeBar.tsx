import type { Notice } from './store';

/**
 * Messages for the user, at the bottom of the screen. The live regions stay
 * mounted so screen readers announce each new message.
 */
export function NoticeBar({ notice, onDismiss }: { notice: Notice | null; onDismiss: () => void }) {
  const box = (tone: Notice['tone']) => {
    const show = notice?.tone === tone;
    return (
      <div role={tone === 'error' ? 'alert' : 'status'} className={show ? 'pointer-events-auto' : 'sr-only'}>
        {show && (
          <div
            key={notice.id}
            data-testid="notice"
            className={`flex items-center gap-3 rounded-md border px-4 py-3 text-sm shadow-lg animate-fade-in ${
              tone === 'error' ? 'bg-[#fff5f5] border-[#fc8181] text-red-800' : 'bg-white border-mt-border text-mt-text'
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={onDismiss} className="text-mt-text3 hover:text-mt-text" aria-label="Dismiss">
              ×
            </button>
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
      {box('info')}
      {box('error')}
    </div>
  );
}

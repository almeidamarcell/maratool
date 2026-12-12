// Memory files: Share (native share sheet, else the clipboard), Save (a
// download) and Load (a .txt file). Each returns the message to show, if any.
import type { Model } from './keymap';

export interface Message {
  text: string;
  tone: 'info' | 'error';
}

/** Generous: real memory files are a few kilobytes. */
export const MAX_MEMORY_FILE_BYTES = 1024 * 1024;

const NAME: Record<Model, string> = { '12c': 'HP-12C', '15c': 'HP-15C' };

export function memoryFileName(model: Model): string {
  return `hp${model}-memory.txt`;
}

/** The browser features Share uses (all optional). */
export interface ShareHost {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
  writeText?: (text: string) => Promise<void>;
}

export function browserShareHost(): ShareHost {
  const nav = navigator as Partial<Navigator>;
  return {
    canShare: nav.canShare?.bind(navigator),
    share: nav.share?.bind(navigator),
    writeText: nav.clipboard ? (t) => navigator.clipboard.writeText(t) : undefined,
  };
}

export async function shareMemory(model: Model, text: string, host: ShareHost): Promise<Message | null> {
  const file = new File([text], memoryFileName(model), { type: 'text/plain' });
  const data: ShareData = { files: [file], title: `${NAME[model]} memory`, text: `${NAME[model]} calculator memory` };
  if (host.share && host.canShare?.({ files: [file] })) {
    try {
      await host.share(data);
      return null;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null;
      // Sharing failed for another reason: fall back to the clipboard.
    }
  }
  try {
    if (!host.writeText) throw new Error('no clipboard');
    await host.writeText(text);
    return {
      text: 'Sharing files is not supported on this browser. Memory data has been copied to clipboard!',
      tone: 'info',
    };
  } catch {
    return {
      text: 'Sharing files is not supported on this browser, and the clipboard is blocked. Use Save memory instead.',
      tone: 'error',
    };
  }
}

/** Downloads the memory file. */
export function saveMemory(model: Model, text: string): Message | null {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = memoryFileName(model);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return null;
  } catch {
    return { text: 'Failed to save memory.', tone: 'error' };
  }
}

/**
 * Reads a picked file and hands its text to `load`, which throws (leaving
 * the calculator unchanged) when the engine refuses it.
 */
export async function loadMemoryFile(file: File, load: (text: string) => { saved: boolean }): Promise<Message> {
  if (file.size > MAX_MEMORY_FILE_BYTES) {
    return { text: 'This file is too large to be a calculator memory file.', tone: 'error' };
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { text: 'Failed to read the file.', tone: 'error' };
  }
  if (!text.trim()) return { text: 'This file is empty.', tone: 'error' };
  let saved: boolean;
  try {
    ({ saved } = load(text));
  } catch (e) {
    return { text: e instanceof Error && e.message ? e.message : 'Failed to parse memory file.', tone: 'error' };
  }
  return saved
    ? { text: 'Memory loaded successfully!', tone: 'info' }
    : { text: "Memory loaded successfully! (This browser couldn't keep it for your next visit.)", tone: 'info' };
}

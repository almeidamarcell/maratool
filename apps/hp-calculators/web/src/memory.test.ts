import { describe, expect, test, vi } from 'vitest';
import { MAX_MEMORY_FILE_BYTES, loadMemoryFile, memoryFileName, shareMemory, type ShareHost } from './memory';

const TEXT = '{\n  "format": "hp-calculators/1",\n  "model": "12c"\n}';

describe('share_fallbacks', () => {
  test('file sharing: the native share sheet with the file, title and text; no message', async () => {
    const share = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    const host: ShareHost = { canShare: () => true, share, writeText };
    expect(await shareMemory('12c', TEXT, host)).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    const data = share.mock.calls[0] as unknown as [ShareData];
    expect(data[0].title).toBe('HP-12C memory');
    expect(data[0].text).toBe('HP-12C calculator memory');
    const file = data[0].files![0];
    expect(file.name).toBe('hp12c-memory.txt');
    expect(file.type).toBe('text/plain');
    expect(await file.text()).toBe(TEXT);
  });

  test('15C names', async () => {
    const share = vi.fn(async () => {});
    await shareMemory('15c', TEXT, { canShare: () => true, share, writeText: async () => {} });
    const [data] = share.mock.calls[0] as unknown as [ShareData];
    expect(data.title).toBe('HP-15C memory');
    expect(data.text).toBe('HP-15C calculator memory');
    expect(data.files![0].name).toBe('hp15c-memory.txt');
  });

  test('cancelling the share sheet says nothing', async () => {
    const share = vi.fn(async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    const writeText = vi.fn(async () => {});
    expect(await shareMemory('12c', TEXT, { canShare: () => true, share, writeText })).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });

  test('no file sharing: copies to the clipboard and says so', async () => {
    const writeText = vi.fn(async () => {});
    for (const host of [{ writeText }, { canShare: () => false, share: async () => {}, writeText }] as ShareHost[]) {
      expect(await shareMemory('12c', TEXT, host)).toEqual({
        text: 'Sharing files is not supported on this browser. Memory data has been copied to clipboard!',
        tone: 'info',
      });
    }
    expect(writeText).toHaveBeenCalledWith(TEXT);
  });

  test('a failing share sheet also falls back to the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    const share = async () => {
      throw new DOMException('denied', 'NotAllowedError');
    };
    expect((await shareMemory('12c', TEXT, { canShare: () => true, share, writeText }))?.tone).toBe('info');
    expect(writeText).toHaveBeenCalledWith(TEXT);
  });

  test('clipboard blocked too: a visible error, not silence', async () => {
    const writeText = async () => {
      throw new DOMException('blocked', 'NotAllowedError');
    };
    const notice = await shareMemory('12c', TEXT, { writeText });
    expect(notice?.tone).toBe('error');
    expect(notice?.text).toMatch(/Save memory/);
    expect((await shareMemory('12c', TEXT, {}))?.tone).toBe('error');
  });
});

describe('load_errors_are_reported', () => {
  const file = (text: string, name = 'm.txt') => new File([text], name, { type: 'text/plain' });

  test('success', async () => {
    const load = vi.fn(() => ({ saved: true }));
    expect(await loadMemoryFile(file(TEXT), load)).toEqual({ text: 'Memory loaded successfully!', tone: 'info' });
    expect(load).toHaveBeenCalledWith(TEXT);
  });

  test('loaded but the browser could not keep it: still a success, with a note', async () => {
    const load = vi.fn(() => ({ saved: false }));
    const notice = await loadMemoryFile(file(TEXT), load);
    expect(notice?.tone).toBe('info');
    expect(notice?.text).toMatch(/^Memory loaded successfully!/);
    expect(notice?.text).toMatch(/couldn't keep it/);
  });

  test('a file for the other model: the engine error', async () => {
    const load = vi.fn(() => {
      throw new Error('This memory file is for the HP-15C, not the HP-12C.');
    });
    expect(await loadMemoryFile(file(TEXT), load)).toEqual({
      text: 'This memory file is for the HP-15C, not the HP-12C.',
      tone: 'error',
    });
  });

  test('garbage: the engine error', async () => {
    const load = () => {
      throw new Error('This memory file format is not supported.');
    };
    expect(await loadMemoryFile(file('hello'), load)).toEqual({ text: 'This memory file format is not supported.', tone: 'error' });
  });

  test('an empty file never reaches the engine', async () => {
    const load = vi.fn();
    expect(await loadMemoryFile(file('  \n'), load)).toEqual({ text: 'This file is empty.', tone: 'error' });
    expect(load).not.toHaveBeenCalled();
  });

  test('a huge file is refused before reading it', async () => {
    const load = vi.fn();
    const big = new File([new Uint8Array(MAX_MEMORY_FILE_BYTES + 1)], 'big.txt');
    const notice = await loadMemoryFile(big, load);
    expect(notice.tone).toBe('error');
    expect(notice.text).toMatch(/too large/);
    expect(load).not.toHaveBeenCalled();
  });

  test('an unexpected failure still says something', async () => {
    const load = () => {
      throw 'boom';
    };
    expect(await loadMemoryFile(file(TEXT), load)).toEqual({ text: 'Failed to parse memory file.', tone: 'error' });
  });
});

test('file names', () => {
  expect(memoryFileName('12c')).toBe('hp12c-memory.txt');
  expect(memoryFileName('15c')).toBe('hp15c-memory.txt');
});

// A "<source>-to-<target>" tool whose file picker filters out <source> looks
// broken on the primary path: clicking the drop zone opens a dialog with the
// user's file greyed out. scripts/archive/generate-ezgif-wave.mjs collapsed
// every non-GIF tool to one ffmpeg accept list and dropped the per-tool
// `accept` from its own config, so /apng-to-gif/, /avif-to-gif/, /tgs-to-gif/
// and /mng-to-gif/ all shipped accepting MP4, WebM, MOV, MP3 and WAV instead.
import { describe, test, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { resolve } from 'path'

const ROOT = resolve(import.meta.dirname, '..')
const PAGES = resolve(ROOT, 'src/pages/web-tools')

// A source token is satisfied by any of these substrings in the accept string.
// Formats with no dedicated MIME type, or that legitimately take anything of a
// kind, list the broader match they are allowed to settle for.
const ACCEPTED_AS = {
  jpg: ['jpeg', 'jpg'],
  jpeg: ['jpeg', 'jpg'],
  apng: ['apng', '.apng'],
  tgs: ['tgs'],
  mvimg: ['jpeg', 'jpg'],
  livephoto: ['heic', 'quicktime', 'mov'],
  images: ['image/'],
  static: ['image/'],
  video: ['video/'],
  excel: ['xls'],
}

function accept(src) {
  const m = src.match(/type="file"[^>]*accept="([^"]*)"/) || src.match(/accept="([^"]*)"[^>]*hidden/)
  return m ? m[1].toLowerCase() : null
}

const cases = readdirSync(PAGES)
  .filter(f => f.endsWith('.astro'))
  .map(f => ({ slug: f.replace('.astro', ''), src: readFileSync(resolve(PAGES, f), 'utf-8') }))
  .map(p => ({ ...p, m: p.slug.match(/^([a-z0-9]+)-to-([a-z0-9]+)$/), acc: accept(p.src) }))
  .filter(p => p.m && p.acc)

describe('converter file inputs accept their own source format', () => {
  test('the scan finds the converter pages', () => {
    expect(cases.length).toBeGreaterThan(25)
  })

  test('every <source>-to-<target> page accepts <source>', () => {
    const wrong = []
    for (const c of cases) {
      const source = c.m[1]
      const tokens = ACCEPTED_AS[source] || [source]
      if (!tokens.some(t => c.acc.includes(t))) wrong.push(`${c.slug}: accept="${c.acc}" offers no ${source}`)
    }
    expect(wrong, `file pickers that hide their own input format:\n${wrong.join('\n')}`).toEqual([])
  })
})

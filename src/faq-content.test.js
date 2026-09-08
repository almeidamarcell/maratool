// Two failure modes that shipped together on the wave-generated pages.
//
// 1. 121 pages carried a FAQ whose four answers were byte-identical to those
//    on 55 to 64 siblings, alongside an identical three-step how-to. On a page
//    whose only other content is the tool UI, that leaves near-duplicates at
//    scale - and one of the shared answers ("GIF: 50 MB. Video/audio: 200 MB")
//    was simply wrong on the PDF and image tools that inherited it.
//
// 2. 39 pages marked up a fuller Q&A in FAQPage JSON-LD than the abbreviated
//    version shown on the page. Google requires marked-up content to be
//    visible, so a paraphrase is a structured-data violation.
import { describe, test, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, resolve } from 'path'

const ROOT = resolve(import.meta.dirname, '..')

function walk(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, acc)
    else if (e.endsWith('.astro')) acc.push(p)
  }
  return acc
}

const un = s => s.replace(/\\'/g, "'")
const pages = walk(resolve(ROOT, 'src/pages')).map(p => {
  const src = readFileSync(p, 'utf-8')
  return {
    file: p.slice(p.indexOf('src/pages/')),
    visible: [...src.matchAll(/\{ q: '((?:[^'\\]|\\.)*)', a: '((?:[^'\\]|\\.)*)' \}/g)].map(m => [un(m[1]), un(m[2])]),
    marked: [...src.matchAll(/name: '((?:[^'\\]|\\.)*)', acceptedAnswer: \{ '@type': 'Answer', text: '((?:[^'\\]|\\.)*)' \}/g)].map(m => [un(m[1]), un(m[2])]),
    howTo: [...(src.match(/const howTo = \[([\s\S]*?)\]\s*\n/) || [, ''])[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => un(m[1])),
  }
})

const withFaq = pages.filter(p => p.visible.length)

describe('FAQ content', () => {
  test('the scan reaches the pages', () => {
    expect(withFaq.length).toBeGreaterThan(450)
    expect(pages.filter(p => p.marked.length).length).toBeGreaterThan(250)
  })

  test('FAQPage markup mirrors the visible FAQ exactly', () => {
    const off = pages
      .filter(p => p.visible.length && p.marked.length)
      .filter(p => JSON.stringify(p.visible) !== JSON.stringify(p.marked))
      .map(p => p.file)
    expect(off, `FAQ markup that is not visible on the page:\n${off.join('\n')}`).toEqual([])
  })

  test('no page repeats the entire FAQ answer set of another page', () => {
    const seen = new Map()
    const clones = []
    for (const p of withFaq) {
      if (p.visible.length < 3) continue
      const sig = p.visible.map(([, a]) => a).join(' ')
      if (seen.has(sig)) clones.push(`${p.file} duplicates ${seen.get(sig)}`)
      else seen.set(sig, p.file)
    }
    expect(clones, `pages whose whole FAQ is a copy:\n${clones.join('\n')}`).toEqual([])
  })

  test('no page repeats the entire how-to of another page', () => {
    const seen = new Map()
    const clones = []
    for (const p of pages) {
      if (p.howTo.length < 3) continue
      const sig = p.howTo.join(' ')
      if (seen.has(sig)) clones.push(`${p.file} duplicates ${seen.get(sig)}`)
      else seen.set(sig, p.file)
    }
    expect(clones, `pages whose whole how-to is a copy:\n${clones.join('\n')}`).toEqual([])
  })
})

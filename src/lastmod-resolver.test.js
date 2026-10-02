// Unit tests for the page-lastmod resolver.
//
// These cover the branches that produced the production bug: a build machine
// whose git history cannot be read stamping every page with the build date.
// The invariants in seo-invariants.test.js check the committed snapshot is
// sane; these check the code that reads it, including the paths that only
// fire on a deploy box (shallow clone, absent git, dynamic routes).

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { resolve, dirname } from 'path'

import {
  createPageLastModResolver,
  isShallowRepo,
  loadPageLastMod,
  readLastModSnapshot,
  writeLastModSnapshot,
} from '../scripts/lib/git-lastmod.mjs'

let root

function write(relPath, contents) {
  const abs = resolve(root, relPath)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, contents, 'utf-8')
  return abs
}

function snapshot(obj) {
  write('src/data/page-lastmod.json', JSON.stringify(obj, null, 2))
}

beforeEach(() => {
  // Outside any git checkout, so `git log` yields nothing and the snapshot is
  // the only source — the same position a deploy build is in.
  root = mkdtempSync(resolve(tmpdir(), 'lastmod-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('readLastModSnapshot', () => {
  test('returns an empty object when the snapshot is absent', () => {
    expect(readLastModSnapshot(root)).toEqual({})
  })

  test('ignores a corrupt snapshot instead of throwing the build', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    write('src/data/page-lastmod.json', '{ this is not json')
    expect(readLastModSnapshot(root)).toEqual({})
    expect(warn).toHaveBeenCalled()
  })

  test('round-trips through writeLastModSnapshot with sorted keys', () => {
    writeLastModSnapshot(root, new Map([
      ['src/pages/zebra.astro', '2026-01-02'],
      ['src/pages/alpha.astro', '2026-03-04'],
    ]))
    const written = readLastModSnapshot(root)
    expect(Object.keys(written)).toEqual(['src/pages/alpha.astro', 'src/pages/zebra.astro'])
    expect(written['src/pages/zebra.astro']).toBe('2026-01-02')
  })
})

describe('isShallowRepo', () => {
  test('returns false outside a git checkout rather than throwing', () => {
    expect(isShallowRepo(root)).toBe(false)
  })

  test('detects a --depth=1 clone, which is what the deploy build gets', () => {
    const origin = resolve(root, 'origin')
    mkdirSync(origin, { recursive: true })
    const git = args => execFileSync('git', args, { cwd: origin, stdio: 'ignore' })
    git(['init', '-q'])
    git(['config', 'user.email', 'test@example.com'])
    git(['config', 'user.name', 'Test'])
    // The throwaway repo inherits ~/.gitconfig. With commit.gpgsign=true and an
    // external signer (1Password, gpg-agent), `git commit` blocks forever
    // waiting for an approval prompt nobody can answer from a test runner.
    git(['config', 'commit.gpgsign', 'false'])
    git(['config', 'tag.gpgsign', 'false'])
    writeFileSync(resolve(origin, 'a.txt'), 'one')
    git(['add', '-A'])
    git(['commit', '-qm', 'first'])
    writeFileSync(resolve(origin, 'a.txt'), 'two')
    git(['add', '-A'])
    git(['commit', '-qm', 'second'])

    const shallow = resolve(root, 'shallow')
    execFileSync('git', ['clone', '--depth=1', '-q', `file://${origin}`, shallow], { stdio: 'ignore' })

    expect(isShallowRepo(shallow)).toBe(true)
    expect(isShallowRepo(origin)).toBe(false)
  })
})

describe('loadPageLastMod', () => {
  test('preserves history through a committed web-tools move and dates later edits', () => {
    const git = (args, date) => execFileSync('git', args, {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) },
    })
    git(['init', '-q'])
    git(['config', 'user.email', 'test@example.com'])
    git(['config', 'user.name', 'Test'])
    git(['config', 'commit.gpgsign', 'false'])
    write('src/pages/alpha.astro', 'Original alpha content\nhttps://maratool.com/alpha/\n')
    write('src/pages/beta.astro', 'Original beta content\n')
    git(['add', '-A'])
    git(['commit', '-qm', 'original tools'], '2026-05-01T12:00:00Z')
    mkdirSync(resolve(root, 'src/pages/web-tools'))
    git(['mv', 'src/pages/alpha.astro', 'src/pages/web-tools/alpha.astro'])
    git(['mv', 'src/pages/beta.astro', 'src/pages/web-tools/beta.astro'])
    git(['commit', '-qm', 'move routes'], '2026-09-01T12:00:00Z')
    write('src/pages/web-tools/alpha.astro', 'Original alpha content\nhttps://maratool.com/web-tools/alpha/\n')
    write('src/pages/web-tools/beta.astro', 'Updated beta content\n')
    git(['add', '-A'])
    git(['commit', '-qm', 'edit beta'], '2026-09-20T12:00:00Z')
    const dates = loadPageLastMod(root)
    expect(dates.get('src/pages/web-tools/alpha.astro')).toBe('2026-05-01')
    expect(dates.get('src/pages/web-tools/beta.astro')).toBe('2026-09-20')
  })

  test('uses the committed snapshot when git history is unreadable', () => {
    write('src/pages/base64.astro', '')
    write('src/pages/jwt-decoder.astro', '')
    snapshot({
      'src/pages/base64.astro': '2026-07-31',
      'src/pages/jwt-decoder.astro': '2026-05-23',
    })
    const dates = loadPageLastMod(root)
    expect(dates.get('src/pages/base64.astro')).toBe('2026-07-31')
    expect(dates.get('src/pages/jwt-decoder.astro')).toBe('2026-05-23')
  })

  test('drops snapshot entries whose source file was deleted', () => {
    write('src/pages/kept.astro', '')
    snapshot({
      'src/pages/kept.astro': '2026-07-31',
      'src/pages/deleted.astro': '2026-05-23',
    })
    const dates = loadPageLastMod(root)
    expect(dates.has('src/pages/kept.astro')).toBe(true)
    expect(dates.has('src/pages/deleted.astro')).toBe(false)
  })

  test('dates a page that exists but is not in the snapshot as today', () => {
    // A tool added in the commit currently being made. Without this it has no
    // entry at all and the page-lastmod invariant fails on that very commit.
    write('src/pages/brand-new-tool.astro', '')
    snapshot({})
    const today = new Date().toISOString().split('T')[0]
    expect(loadPageLastMod(root).get('src/pages/brand-new-tool.astro')).toBe(today)
  })

  test('walks nested page directories', () => {
    write('src/pages/web-tools/exercises/index.astro', '')
    write('src/pages/vs/[category]/[pair].astro', '')
    snapshot({})
    const dates = loadPageLastMod(root)
    expect(dates.has('src/pages/web-tools/exercises/index.astro')).toBe(true)
    expect(dates.has('src/pages/vs/[category]/[pair].astro')).toBe(true)
  })

  test('returns an empty map when there are no pages at all', () => {
    expect(loadPageLastMod(root).size).toBe(0)
  })
})

describe('createPageLastModResolver', () => {
  function seed() {
    write('src/pages/index.astro', '')
    write('src/pages/qr-code-generator.astro', '')
    write('src/pages/web-tools/exercises/index.astro', '')
    write('src/pages/web-tools/exercises/[slug].astro', '')
    write('src/pages/web-tools/exercises/muscle/[muscle]/[...page].astro', '')
    write('src/pages/vs/[category]/[pair].astro', '')
    snapshot({
      'src/pages/index.astro': '2026-08-12',
      'src/pages/qr-code-generator.astro': '2026-07-31',
      'src/pages/web-tools/exercises/index.astro': '2026-06-01',
      'src/pages/web-tools/exercises/[slug].astro': '2026-08-18',
      'src/pages/web-tools/exercises/muscle/[muscle]/[...page].astro': '2026-08-18',
      'src/pages/vs/[category]/[pair].astro': '2026-08-12',
    })
    return createPageLastModResolver(root)
  }

  test('resolves a flat page file', () => {
    expect(seed()('/qr-code-generator/')).toBe('2026-07-31')
  })

  test('resolves the homepage', () => {
    expect(seed()('/')).toBe('2026-08-12')
  })

  test('resolves a directory route via its index file', () => {
    expect(seed()('/web-tools/exercises/')).toBe('2026-06-01')
  })

  test('dates dynamic routes from the route file that generates them', () => {
    const r = seed()
    expect(r('/web-tools/exercises/barbell-squat/')).toBe('2026-08-18')
    expect(r('/vs/developer/json-vs-yaml/')).toBe('2026-08-12')
  })

  test('resolves a rest-parameter route across extra segments', () => {
    expect(seed()('/web-tools/exercises/muscle/chest/2/')).toBe('2026-08-18')
  })

  test('falls back to the newest known date, never the clock', () => {
    // A no-op redeploy must not advance lastmod. Anything unmatched gets the
    // newest real page date, which is stable across rebuilds.
    const today = new Date().toISOString().split('T')[0]
    const resolved = seed()('/nothing/maps/here/')
    expect(resolved).toBe('2026-08-18')
    expect(resolved).not.toBe(today)
  })

  test('does not let a dynamic route shadow a real page file', () => {
    // /exercises/ has its own index.astro and must win over [slug].astro.
    expect(seed()('/web-tools/exercises/')).not.toBe('2026-08-18')
  })
})

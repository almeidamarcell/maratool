// One-pass git lastmod map for src/pages.
//
// The sitemap serializer and gen-lastmod.mjs both need "when was this page's
// source last committed". Spawning `git log -1` per page meant ~1300 git
// processes per build; instead we walk the log once (newest-first) and take
// the first commit date seen for each file.

import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'

// Committed snapshot of file → last-commit date. It exists because the deploy
// build cannot read git history: Cloudflare Pages checks out with --depth=1,
// and on a shallow clone `git log --name-only` attributes EVERY file to the one
// commit it can see. So the map comes back full and plausible, just uniformly
// dated at HEAD. That is not hypothetical — it shipped, and all 2,101 sitemap
// entries plus every "Last updated" line and schema.org dateModified on the
// site carried one identical date that jumped forward on each deploy.
//
// Hence: on a shallow clone the git map is discarded outright in favour of this
// snapshot. Trusting it "as a layer on top" would reintroduce the bug exactly.
export const SNAPSHOT_PATH = 'src/data/page-lastmod.json'

// Keyed by root: astro.config.mjs passes process.cwd() and gen-lastmod.mjs
// passes ROOT, so a single shared slot would hand the second caller the first
// caller's map.
const cache = new Map()

export function buildLastModMap(root) {
  if (cache.has(root)) return cache.get(root)
  const map = new Map()
  try {
    const out = execSync('git log --format=%x01%aI --patch --find-renames -- src/pages', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore'],
      cwd: root,
      maxBuffer: 128 * 1024 * 1024,
    })
    let currentDate = null
    let change = null
    const movedTargets = new Map()
    function finishChange() {
      if (!change || !currentDate) return
      const { oldPath, path, removed, added } = change
      if (path === oldPath.replace(/^src\/pages\//, 'src/pages/web-tools/')) {
        // Follow the directory migration without stamping every tool with
        // its move date. A later content edit still wins (newest first).
        movedTargets.set(oldPath, path)
        return
      }
      const normalize = lines => lines.map(line => line.replaceAll('/web-tools/', '/')).join('\n')
      // Updating canonical/schema/embed URLs after the move is still routing
      // maintenance. It must not replace a tool's actual content date.
      if (removed.length && normalize(removed) === normalize(added)) return
      if (change.deleted) return
      if (!map.has(path)) map.set(path, currentDate)
      const moved = movedTargets.get(path)
      if (moved && !map.has(moved)) map.set(moved, currentDate)
    }
    for (const line of out.split('\n')) {
      if (line.charCodeAt(0) === 1) {
        finishChange()
        change = null
        currentDate = line.slice(1).split('T')[0]
      } else if (line.startsWith('diff --git ')) {
        finishChange()
        const paths = line.match(/^diff --git a\/(.+) b\/(.+)$/)
        change = paths ? { oldPath: paths[1], path: paths[2], removed: [], added: [], deleted: false } : null
      } else if (change) {
        if (line.startsWith('deleted file mode')) change.deleted = true
        else if (line.startsWith('-') && !line.startsWith('---')) change.removed.push(line.slice(1))
        else if (line.startsWith('+') && !line.startsWith('+++')) change.added.push(line.slice(1))
      }
    }
    finishChange()
  } catch (err) {
    // Not a git checkout (e.g. tarball deploy) — callers fall back per-file.
    // A buffer overflow is NOT that, and silently zeroing every lastmod would
    // look identical, so make it loud.
    if (err && err.code === 'ENOBUFS') {
      console.warn('git-lastmod: git log exceeded maxBuffer — lastmod falls back to build date')
    }
  }

  // Follow the October 2026 move of the tool pages into src/pages/web-tools/.
  // `git log --name-only` reports the path a commit touched, so a page that
  // moved has no history under its new path and would fall back to the build
  // date — all 538 of them stamped with whatever day the deploy ran, which is
  // the exact failure the header above exists to prevent. The old path keeps
  // its full history (the move does not rewrite it), so inherit from it.
  // A page edited since the move already has its own entry and is untouched,
  // because the map is first-seen-wins and newest commits come first.
  for (const [path, date] of [...map]) {
    if (path.startsWith('src/pages/web-tools/')) continue
    const moved = path.replace(/^src\/pages\//, 'src/pages/web-tools/')
    if (!map.has(moved)) map.set(moved, date)
  }

  cache.set(root, map)
  return map
}

export function readLastModSnapshot(root) {
  const file = resolve(root, SNAPSHOT_PATH)
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf-8'))
  } catch {
    // A corrupt snapshot must not take the build down; git history (when
    // present) still covers it, and gen-lastmod rewrites the file.
    console.warn(`git-lastmod: could not parse ${SNAPSHOT_PATH} — ignoring it`)
    return {}
  }
}

export function writeLastModSnapshot(root, map) {
  const obj = {}
  for (const file of [...map.keys()].sort()) obj[file] = map.get(file)
  const file = resolve(root, SNAPSHOT_PATH)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf-8')
}

export function isShallowRepo(root) {
  try {
    return execSync('git rev-parse --is-shallow-repository', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore'],
      cwd: root,
    }).trim() === 'true'
  } catch {
    return false // not a git checkout at all; the snapshot covers it
  }
}

/**
 * file path (`src/pages/base64.astro`) → `YYYY-MM-DD`, from the committed
 * snapshot with real git history layered on top where it can be trusted.
 * Pages deleted since the snapshot was written are dropped so it cannot grow
 * without bound.
 */
export function loadPageLastMod(root) {
  const merged = new Map(Object.entries(readLastModSnapshot(root)))
  if (isShallowRepo(root)) {
    console.warn(
      `git-lastmod: shallow clone — every file would report HEAD's date, so ` +
        `git history is ignored and ${SNAPSHOT_PATH} is used as-is.`,
    )
  } else {
    for (const [file, date] of buildLastModMap(root)) merged.set(file, date)
  }
  for (const file of [...merged.keys()]) {
    if (!existsSync(resolve(root, file))) merged.delete(file)
  }
  // A page that exists but has no commit date is one nobody has committed yet,
  // so today IS its last-modified date. Without this a freshly added tool has
  // no entry at all, which trips the page-lastmod invariant and blocks the
  // build on exactly the commit that introduces the tool.
  const today = new Date().toISOString().split('T')[0]
  for (const file of listPageFiles(root)) {
    if (!merged.has(file)) merged.set(file, today)
  }
  return merged
}

function listPageFiles(root) {
  const dir = resolve(root, 'src/pages')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true })
    .filter(entry => typeof entry === 'string' && entry.endsWith('.astro'))
    .map(entry => `src/pages/${entry.split(sep).join('/')}`)
}

const RE_SPECIALS = /[.*+?^${}()|[\]\\]/g

// `src/pages/vs/[category]/[pair].astro` → /^\/vs\/[^/]+\/[^/]+$/
function routeToRegex(file) {
  const path = file.replace(/^src\/pages/, '').replace(/\.astro$/, '').replace(/\/index$/, '')
  const body = path
    .split('/')
    .map(seg => {
      if (!seg) return ''
      if (/^\[\.\.\..+\]$/.test(seg)) return '(?:/.+)?' // rest param matches zero or more segments
      if (/^\[.+\]$/.test(seg)) return '/[^/]+'
      return '/' + seg.replace(RE_SPECIALS, '\\$&')
    })
    .join('')
  return new RegExp(`^${body || '/'}$`)
}

/**
 * Returns `(pathname) => 'YYYY-MM-DD'` for sitemap lastmod.
 *
 * Most URLs map straight to a source file. The ~1,250 that do not (every
 * /exercises/* and /vs/* page) are generated by a dynamic route, so they are
 * dated from the route file that emits them rather than from the clock — a
 * clock fallback re-stamps them on every deploy, including no-op ones.
 */
export function createPageLastModResolver(root) {
  const dates = loadPageLastMod(root)
  const dynamicRoutes = [...dates.keys()]
    .filter(file => file.includes('['))
    .map(file => ({ re: routeToRegex(file), date: dates.get(file) }))
    // Longest pattern first, as a specificity proxy: where two routes could both
    // match a path, the more qualified one should win. Today no two route files
    // in src/pages overlap, so this only matters if one is ever added.
    .sort((a, b) => b.re.source.length - a.re.source.length)

  // Newest known page date, not today's: stable across rebuilds.
  const fallback = [...dates.values()].sort().pop() || new Date().toISOString().split('T')[0]

  return function pageLastMod(pathname) {
    const path = pathname.replace(/\/$/, '') || '/index'
    const direct = dates.get(`src/pages${path}.astro`) || dates.get(`src/pages${path}/index.astro`)
    if (direct) return direct
    for (const route of dynamicRoutes) {
      if (route.re.test(path)) return route.date
    }
    return fallback
  }
}

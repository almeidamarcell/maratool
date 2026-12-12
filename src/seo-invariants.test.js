// Registry-wide invariants that used to be checked by hand (or not at all).
// These are the failure modes that ship silently: a canonical pointing at the
// wrong slug, a related-tools typo producing an internal 404, a meta
// description too short to fill the SERP snippet, and generated artifacts
// drifting from tools.ts because prebuild was not re-run.

import { describe, test, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'fs'
import { resolve } from 'path'
import { tools } from './data/tools.ts'

const ROOT = resolve(import.meta.dirname, '..')
const liveTools = tools.filter(t => t.live)
const liveSlugs = new Set(liveTools.map(t => t.slug))

// Most tool pages are a flat file (src/pages/web-tools/<slug>.astro). A few —
// like the exercises browser, which owns a directory of generated routes — are
// directory routes (src/pages/web-tools/<slug>/index.astro). Falling back to the directory form
// keeps those inside these invariants instead of throwing them out of the run.
function pageSrc(slug) {
  const flat = resolve(ROOT, `src/pages/web-tools/${slug}.astro`)
  return readFileSync(existsSync(flat) ? flat : resolve(ROOT, `src/pages/web-tools/${slug}/index.astro`), 'utf-8')
}

// Handles both `description: '...'` and the wrapped form where the value sits
// on the next line. A too-strict regex silently drops pages from the check.
function metaDescription(src) {
  const m = src.match(/const seo = \{[\s\S]*?\n {2}description:\s*\n?\s*'((?:[^'\\]|\\.)*)'/)
  return m ? m[1].replace(/\\'/g, "'") : null
}

// HealthCalc/ScoreCalc pages have no `seo` literal — the meta comes in as a
// component prop. They were exempted from the length check for that reason,
// and 89 of the 127 drifted under 140 chars while the suite stayed green.
// Those are the pages carrying most of the site's search impressions, so read
// the prop instead of skipping the page.
function propMetaDescription(src) {
  const m = src.match(/\bmetaDescription="([^"]*)"/)
  return m ? m[1] : null
}

function anyMetaDescription(src) {
  return metaDescription(src) ?? propMetaDescription(src)
}

function usesHealthCalc(src) {
  // (\.\./)+ because tool pages moved a directory deeper into web-tools/;
  // pinning the exact depth silently dropped all 127 of them from the scan.
  return /from '(?:\.\.\/)+components\/(HealthCalc|ScoreCalc)\.astro'/.test(src)
}

describe('canonical URLs', () => {
  test('every live tool page declares a canonical matching its slug', () => {
    const wrong = []
    for (const tool of liveTools) {
      const src = pageSrc(tool.slug)
      // HealthCalc/ScoreCalc build the canonical from their `slug` prop, so
      // for those pages the invariant is that the prop matches the filename.
      if (usesHealthCalc(src)) {
        const prop = src.match(/slug="([^"]+)"/)
        if (!prop) wrong.push(`${tool.slug}: HealthCalc without slug prop`)
        else if (prop[1] !== tool.slug) wrong.push(`${tool.slug}: slug prop is "${prop[1]}"`)
        continue
      }
      const m = src.match(/canonical:\s*'([^']+)'/)
      if (!m) { wrong.push(`${tool.slug}: no canonical`); continue }
      const expected = `https://maratool.com/web-tools/${tool.slug}`
      if (m[1] !== expected) wrong.push(`${tool.slug}: ${m[1]}`)
    }
    expect(wrong, `canonical mismatches:\n${wrong.join('\n')}`).toEqual([])
  })
})

describe('internal links resolve', () => {
  test('every relatedTools slug points at a live tool', () => {
    const broken = []
    for (const tool of liveTools) {
      const src = pageSrc(tool.slug)
      const block = src.match(/relatedTools\s*=\s*\[([\s\S]*?)\n\]/)
      if (!block) continue
      for (const m of block[1].matchAll(/slug:\s*'([^']+)'/g)) {
        if (!liveSlugs.has(m[1])) broken.push(`${tool.slug} → ${m[1]}`)
      }
    }
    expect(broken, `related links to missing/dead tools:\n${broken.join('\n')}`).toEqual([])
  })

  test('every internal href ends with a trailing slash', () => {
    // Cloudflare Pages 308-redirects /foo to /foo/ (directory build format).
    // A slash-less internal link makes every crawl hop through a redirect —
    // GSC logged 224 "Page with redirect" pages from exactly this.
    const EXT = /\.[a-zA-Z0-9]{2,12}$/
    const needsSlash = raw => {
      const path = raw.split(/[?#]/)[0]
      return path !== '/' && !path.endsWith('/') && !EXT.test(path)
    }
    const offenders = []
    const walk = dir => {
      for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) walk(rel)
        else if (entry.name.endsWith('.astro') || entry.name.endsWith('.ts')) {
          const src = readFileSync(resolve(ROOT, rel), 'utf-8')
          for (const m of src.matchAll(/href="(\/[^"]*)"/g)) {
            if (needsSlash(m[1])) offenders.push(`${rel}: href="${m[1]}"`)
          }
          for (const m of src.matchAll(/href=\{`(\/[^`]*)`\}/g)) {
            if (needsSlash(m[1])) offenders.push(`${rel}: href={\`${m[1]}\`}`)
          }
          for (const m of src.matchAll(/href="\/' \+ [^\n]*? \+ '([^"]*)"/g)) {
            if (needsSlash('/x' + m[1])) offenders.push(`${rel}: concatenated href missing trailing slash`)
          }
        }
      }
    }
    walk('src/pages')
    walk('src/components')
    walk('src/data')
    expect(offenders, `internal links without trailing slash (each one is a 308 redirect in prod):\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('meta descriptions', () => {
  test('every live tool page description is 140–160 chars', () => {
    const offenders = []
    for (const tool of liveTools) {
      const desc = anyMetaDescription(pageSrc(tool.slug))
      if (desc === null) continue // caught by the parse test below
      if (desc.length < 140 || desc.length > 160) {
        offenders.push(`${tool.slug}: ${desc.length}`)
      }
    }
    expect(offenders, `descriptions outside 140–160:\n${offenders.join('\n')}`).toEqual([])
  })

  test('every live tool page exposes a parsable description', () => {
    // Without this, a page whose seo block stops matching the regex drops out
    // of the length check silently instead of failing.
    const unparsed = []
    for (const tool of liveTools) {
      if (anyMetaDescription(pageSrc(tool.slug)) === null) unparsed.push(tool.slug)
    }
    expect(unparsed, `pages with no parsable meta description: ${unparsed.join(', ')}`).toEqual([])
  })

  test('the HealthCalc prop form is actually being checked', () => {
    // A floor, so a regex break cannot quietly empty the check above.
    const viaProp = liveTools.filter(t => {
      const src = pageSrc(t.slug)
      return usesHealthCalc(src) && propMetaDescription(src) !== null
    })
    expect(viaProp.length).toBeGreaterThan(100)
  })
})

describe('blog descriptions do not restate the tool page', () => {
  // Every blog post shares a slug with a tool page, and 116 of the pairs had
  // meta descriptions that were near paraphrases of each other (one hit 0.88
  // word overlap). Two URLs describing themselves identically is how they end
  // up competing for the same query instead of ranking as guide plus tool.
  // 273 of the descriptions were also under 140 chars, which hands Google an
  // excuse to write its own snippet.
  const BLOG_DIR = resolve(ROOT, 'src/pages/blog')

  function words(text) {
    return new Set(text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3))
  }

  function jaccard(a, b) {
    const x = words(a), y = words(b)
    return [...x].filter(w => y.has(w)).length / new Set([...x, ...y]).size
  }

  const posts = readdirSync(BLOG_DIR)
    .filter(f => f.endsWith('.astro') && f !== 'index.astro')
    .map(f => {
      const slug = f.replace('.astro', '')
      const toolPath = resolve(ROOT, `src/pages/web-tools/${slug}.astro`)
      return {
        slug,
        description: metaDescription(readFileSync(resolve(BLOG_DIR, f), 'utf-8')),
        toolDescription: existsSync(toolPath) ? metaDescription(readFileSync(toolPath, 'utf-8')) : null,
      }
    })
    .filter(p => p.description)

  test('the scan reaches the blog tree', () => {
    expect(posts.length).toBeGreaterThan(300)
    expect(posts.filter(p => p.toolDescription).length).toBeGreaterThan(280)
  })

  test('every blog description is 140-160 chars', () => {
    const offenders = posts
      .filter(p => p.description.length < 140 || p.description.length > 160)
      .map(p => `${p.slug}: ${p.description.length}`)
    expect(offenders, `blog descriptions outside 140-160:\n${offenders.join('\n')}`).toEqual([])
  })

  // Both are humanizer rules CLAUDE.md requires of blog prose, and the meta
  // description is the first prose Google shows. The 280 rewritten in #128
  // followed them; 13 older posts had not been touched and still did not.
  test('no blog description uses an em dash', () => {
    const offenders = posts.filter(p => p.description.includes('—')).map(p => p.slug)
    expect(offenders, `blog descriptions with an em dash:\n${offenders.join('\n')}`).toEqual([])
  })

  test('no blog description ends on the "no upload, no watermark" negation', () => {
    const offenders = posts.filter(p => /no upload, no watermark/i.test(p.description)).map(p => p.slug)
    expect(offenders, `blog descriptions with the tail negation:\n${offenders.join('\n')}`).toEqual([])
  })

  test('no blog description paraphrases its own tool page', () => {
    const offenders = posts
      .filter(p => p.toolDescription)
      .map(p => ({ slug: p.slug, j: jaccard(p.description, p.toolDescription) }))
      .filter(p => p.j > 0.45)
      .map(p => `${p.slug}: ${p.j.toFixed(2)} word overlap with /${p.slug}/`)
    expect(offenders, `blog and tool descriptions too similar:\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('structured-data images are a format Google renders', () => {
  // Google's Article/Organization rich results accept .jpg, .png and .gif —
  // not SVG. 236 BlogPosting schemas pointed `image` at /og/<vertical>.svg and
  // 229 pointed `publisher.logo` at favicon.svg, so every one of those posts
  // was ineligible for the article rich result. gen-og-images.mjs emits the
  // PNG alongside the SVG (and now logo.png too); point the schema at it.
  const RASTER = /\.(png|jpe?g|gif)(\?|$)/i

  function schemaImageUrls() {
    const found = []
    const walk = dir => {
      for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) { walk(rel); continue }
        if (!entry.name.endsWith('.astro')) continue
        const src = readFileSync(resolve(ROOT, rel), 'utf-8')
        for (const m of src.matchAll(/\b(?:image|logo|thumbnailUrl|contentUrl):\s*'(https:\/\/maratool\.com\/[^']+)'/g)) {
          found.push({ file: rel, url: m[1] })
        }
        for (const m of src.matchAll(/\blogo:\s*\{[^}]*url:\s*'(https:\/\/maratool\.com\/[^']+)'/g)) {
          found.push({ file: rel, url: m[1] })
        }
      }
    }
    walk('src/pages')
    walk('src/layouts')
    return found
  }

  const urls = schemaImageUrls()

  test('the scan finds the schema image fields', () => {
    expect(urls.length).toBeGreaterThan(200)
  })

  test('no schema image or logo points at an SVG', () => {
    const svg = urls.filter(u => !RASTER.test(u.url)).map(u => `${u.file}: ${u.url}`)
    expect(svg, `schema images must be PNG/JPG/GIF:\n${svg.join('\n')}`).toEqual([])
  })

  test('every referenced raster exists in public/', () => {
    const missing = [...new Set(urls.map(u => u.url))]
      .map(u => u.replace('https://maratool.com/', ''))
      .filter(rel => !existsSync(resolve(ROOT, 'public', rel)))
    expect(missing, `schema points at files that are not in public/: ${missing.join(', ')}`).toEqual([])
  })
})

describe('a rendered breadcrumb trail also emits BreadcrumbList', () => {
  // ToolShell renders the visible Home > Image > Animated trail from its
  // `breadcrumbs` prop, but the JSON-LD is a separate prop on Base. 82 tool
  // pages and 104 blog posts shipped the trail with no schema, so Google kept
  // showing the bare URL in the SERP instead of the path.
  test('every page passing breadcrumbs to ToolShell also passes breadcrumbSchema', () => {
    const offenders = []
    const walk = dir => {
      for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) { walk(rel); continue }
        if (!entry.name.endsWith('.astro')) continue
        const src = readFileSync(resolve(ROOT, rel), 'utf-8')
        if (!/breadcrumbs=\{/.test(src)) continue
        if (!/breadcrumbSchema/.test(src)) offenders.push(rel)
      }
    }
    walk('src/pages')
    expect(offenders, `pages with a visible trail but no BreadcrumbList:\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('no two pages share a meta description', () => {
  // A tool page and its blog post are separate URLs competing for the same
  // query. Shipping them with byte-identical descriptions tells Google they
  // are the same document — /open-graph-preview/ and /blog/open-graph-preview/
  // went out that way. Titles matter for the same reason.
  function collectSeo() {
    const found = []
    const walk = dir => {
      for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) { walk(rel); continue }
        if (!entry.name.endsWith('.astro')) continue
        const src = readFileSync(resolve(ROOT, rel), 'utf-8')
        // Dynamic routes build their seo block from data, so they have no
        // literal to compare and drop out here by design.
        const title = src.match(/const seo = \{[\s\S]*?\n {2}title:\s*\n?\s*'((?:[^'\\]|\\.)*)'/)
        const propTitle = src.match(/\bmetaTitle="([^"]*)"/)
        found.push({
          file: rel,
          title: title ? title[1].replace(/\\'/g, "'") : propTitle ? propTitle[1] : null,
          description: anyMetaDescription(src),
        })
      }
    }
    walk('src/pages')
    return found
  }

  const pages = collectSeo()

  const dupesOf = field => {
    const seen = new Map()
    for (const page of pages) {
      const value = page[field]
      if (!value) continue
      if (!seen.has(value)) seen.set(value, [])
      seen.get(value).push(page.file)
    }
    return [...seen.entries()]
      .filter(([, files]) => files.length > 1)
      .map(([value, files]) => `${files.join(' + ')} → ${value}`)
  }

  test('the scan actually reaches the page tree', () => {
    // A regex that stops matching would empty this check while reporting green.
    expect(pages.filter(p => p.description).length).toBeGreaterThan(700)
    expect(pages.filter(p => p.title).length).toBeGreaterThan(700)
  })

  test('descriptions are unique across every page with a literal seo block', () => {
    const dupes = dupesOf('description')
    expect(dupes, `duplicate meta descriptions:\n${dupes.join('\n')}`).toEqual([])
  })

  test('titles are unique across every page with a literal seo block', () => {
    const dupes = dupesOf('title')
    expect(dupes, `duplicate <title> values:\n${dupes.join('\n')}`).toEqual([])
  })

  // Google renders roughly 580px of title, about 60-65 characters. Past that
  // the tail is replaced with an ellipsis, and the tail is where these titles
  // put the qualifier that separates them from a competitor. 81 hand-written
  // pages ran over, up to 83 characters; exercise pages already had this
  // budget enforced in exercise-pages.test.js.
  test('titles fit the SERP budget', () => {
    const MAX = 65
    const over = pages
      .filter(p => p.title && p.title.length > MAX)
      .map(p => `${p.file}: ${p.title.length} — ${p.title}`)
    expect(over, `titles over ${MAX} chars:\n${over.join('\n')}`).toEqual([])
  })

  // Tool and blog pages end "… | maratool"; the 15 short hub titles use
  // "… — maratool". Either is fine, dropping the brand entirely is not.
  test('every page keeps the brand suffix', () => {
    const missing = pages
      .filter(p => p.title && !/ [|—] maratool$/.test(p.title))
      .map(p => `${p.file}: ${p.title}`)
    expect(missing, `titles with no brand suffix:\n${missing.join('\n')}`).toEqual([])
  })
})

// palette-tools.json is gitignored (prebuild output), so on a fresh clone these
// skip rather than pass — a silent early-return would report green without
// asserting anything.
const PALETTE_PATH = resolve(ROOT, 'public/palette-tools.json')
const LLMS_PATH = resolve(ROOT, 'public/llms.txt')

describe('generated artifacts are in sync with tools.ts', () => {
  test.skipIf(!existsSync(PALETTE_PATH))('palette-tools.json lists every live tool', () => {
    const path = PALETTE_PATH
    const palette = JSON.parse(readFileSync(path, 'utf-8'))
    const inPalette = new Set(palette.map(t => t.slug))
    const missing = [...liveSlugs].filter(s => !inPalette.has(s))
    const stale = [...inPalette].filter(s => !liveSlugs.has(s))
    expect(missing, `missing from palette (run npm run gen:palette): ${missing.join(', ')}`).toEqual([])
    expect(stale, `stale entries in palette: ${stale.join(', ')}`).toEqual([])
  })

  test.skipIf(!existsSync(LLMS_PATH))('llms.txt lists every live tool', () => {
    const llms = readFileSync(LLMS_PATH, 'utf-8')
    const missing = [...liveSlugs].filter(s => !llms.includes(`/${s}`))
    expect(missing, `missing from llms.txt (run npm run gen:llms): ${missing.join(', ')}`).toEqual([])
  })
})

describe('blog index stays in sync with post files', () => {
  // The posts array in blog/index.astro is hand-maintained. A post that ships
  // without an index entry is orphaned — no internal link, so it is unlikely
  // to ever be crawled.
  test('every blog post has an index entry and vice versa', () => {
    const idx = readFileSync(resolve(ROOT, 'src/pages/blog/index.astro'), 'utf-8')
    const arr = idx.match(/const posts = \[([\s\S]*?)\n\]/)
    expect(arr, 'could not find posts array in blog/index.astro').not.toBeNull()
    const listed = new Set([...arr[1].matchAll(/slug: '([^']+)'/g)].map(m => m[1]))

    const files = new Set(
      readdirSync(resolve(ROOT, 'src/pages/blog'))
        .filter(f => f.endsWith('.astro') && f !== 'index.astro')
        .map(f => f.replace('.astro', ''))
    )

    const orphanPosts = [...files].filter(s => !listed.has(s))
    const deadEntries = [...listed].filter(s => !files.has(s))
    expect(orphanPosts, `posts missing from blog/index.astro: ${orphanPosts.join(', ')}`).toEqual([])
    expect(deadEntries, `index entries with no post file: ${deadEntries.join(', ')}`).toEqual([])
  })
})

describe('tool blog posts embed their tool', () => {
  test('every blogPost:true tool has a post containing BlogToolEmbed', () => {
    const missing = []
    for (const tool of liveTools.filter(t => t.blogPost)) {
      const path = resolve(ROOT, `src/pages/blog/${tool.slug}.astro`)
      if (!existsSync(path)) { missing.push(`${tool.slug}: no post file`); continue }
      if (!readFileSync(path, 'utf-8').includes('BlogToolEmbed')) {
        missing.push(`${tool.slug}: post has no BlogToolEmbed`)
      }
    }
    expect(missing, `blog embed gaps:\n${missing.join('\n')}`).toEqual([])
  })
})

describe('og:image is a social-renderable format', () => {
  test('Base.astro points og:image at PNG, not SVG', () => {
    const base = readFileSync(resolve(ROOT, 'src/layouts/Base.astro'), 'utf-8')
    const ogFn = base.match(/function ogImageForCanonical[\s\S]*?\n\}/)
    expect(ogFn).not.toBeNull()
    // Facebook/LinkedIn/X do not render SVG previews.
    expect(ogFn[0]).not.toMatch(/\.svg/)
    expect(ogFn[0]).toMatch(/\.png/)
  })
})

describe('tool scripts are bundled by Astro', () => {
  test('no tool page loads ../tools/*.js with type="module"', () => {
    // Astro bundles `<script src="../tools/x.js">` into a hashed /_astro/*.js
    // asset. Adding type="module" opts the tag out of bundling, so Astro emits
    // the raw src verbatim (`/tools/x.js`) — which 404s because there is no
    // dist/tools/ dir, and the tool's JS silently never runs. Build and tests
    // pass anyway; only loading the page in a browser catches it. This locks
    // the whole batch (PR #65 shipped 82 pages broken this way).
    const offenders = []
    for (const tool of liveTools) {
      for (const m of pageSrc(tool.slug).matchAll(/<script([^>]*\bsrc="\.\.\/tools\/[^"]+"[^>]*)>/g)) {
        if (/\btype\s*=\s*"module"/.test(m[1])) offenders.push(`${tool.slug}: <script${m[1]}>`)
      }
    }
    expect(offenders, `tool scripts with type="module" (remove it so Astro bundles them):\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('Astro scoping rule', () => {
  test('no tool page uses a scoped <style> block', () => {
    // Scoped styles add [data-astro-cid-*] selectors that JS-created elements
    // never carry, so the CSS silently no-ops. Tool pages must use is:global.
    // Match every <style ...> form, not just a bare tag — <style lang="scss">
    // and <style define:vars={...}> are scoped too.
    const offenders = []
    for (const tool of liveTools) {
      for (const m of pageSrc(tool.slug).matchAll(/<style([^>]*)>/g)) {
        if (!/\bis:global\b/.test(m[1])) offenders.push(`${tool.slug}: <style${m[1]}>`)
      }
    }
    expect(offenders, `pages with scoped <style> (use <style is:global>):\n${offenders.join('\n')}`).toEqual([])
  })
})

describe('sitemap lastmod is real, not the build clock', () => {
  // The deploy build runs on a shallow clone, so `git log` there returns no
  // usable history and every page fell through to `new Date()`. Production
  // shipped all 2,101 sitemap entries — plus every "Last updated" line and
  // every schema.org dateModified — carrying one identical date that advanced
  // on each deploy. src/data/page-lastmod.json is the committed fallback that
  // survives the shallow clone; these tests keep it honest.
  const snapshot = JSON.parse(readFileSync(resolve(ROOT, 'src/data/page-lastmod.json'), 'utf-8'))

  test('every live tool page has a committed lastmod entry', () => {
    const missing = liveTools
      .map(t => t.slug)
      .filter(slug => !snapshot[`src/pages/web-tools/${slug}.astro`] && !snapshot[`src/pages/web-tools/${slug}/index.astro`])
    expect(missing, `tools absent from page-lastmod.json (run \`node scripts/gen-lastmod.mjs\`):\n${missing.join('\n')}`).toEqual([])
  })

  test('entries point at source files that still exist', () => {
    const stale = Object.keys(snapshot).filter(file => !existsSync(resolve(ROOT, file)))
    expect(stale, `page-lastmod.json references deleted files:\n${stale.join('\n')}`).toEqual([])
  })

  test('every date is a well-formed calendar date', () => {
    // The snapshot is committed, so it is hand-editable, and its values go
    // straight into <lastmod>. A malformed date there yields an invalid
    // sitemap that Google rejects wholesale — cheaper to catch here.
    const malformed = Object.entries(snapshot).filter(([, date]) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return true
      const parsed = new Date(`${date}T00:00:00Z`)
      return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
    })
    expect(malformed, `page-lastmod.json has malformed dates:\n${malformed.map(e => e.join(' → ')).join('\n')}`).toEqual([])
  })

  test('resolver dates every sitemap-eligible page from history, not today', async () => {
    const { createPageLastModResolver } = await import('../scripts/lib/git-lastmod.mjs')
    const resolver = createPageLastModResolver(ROOT)
    const today = new Date().toISOString().split('T')[0]
    const known = new Set(Object.values(snapshot))

    const dates = liveTools.map(t => resolver(`/web-tools/${t.slug}/`))
    const invented = dates.filter(d => !known.has(d))
    expect(invented, 'resolver returned dates absent from the snapshot — it fell back to the clock').toEqual([])

    // The production bug collapses every page onto HEAD's date: one distinct
    // value, 100% of pages dated today, nothing old left. Assert against that
    // shape directly. The previous form capped today's share at 50%, which a
    // release that legitimately edits half the catalog in one day also trips —
    // and the branch that added this comment did exactly that. Each clause
    // below still fails outright under the shallow-clone map.
    const share = d => dates.filter(x => x === d).length / dates.length
    const monthAgo = Date.now() - 30 * 864e5

    expect(new Set(dates).size, 'every page shares one date — the git map came from a shallow clone').toBeGreaterThan(4)
    expect(share(today), 'the whole catalog is dated today').toBeLessThan(0.9)
    expect(
      dates.filter(x => Date.parse(`${x}T00:00:00Z`) < monthAgo).length / dates.length,
      'no page kept a date older than a month — history was discarded',
    ).toBeGreaterThan(0.15)
  })
})

// Balanced-bracket reader: pull the source between an opening delimiter and its
// real partner. A lazy regex terminator (`[\s\S]*?\n {4}\)\}`) pins the test to
// one indentation depth, so reformatting Base.astro fails the suite while the
// beacon is intact — and it can also stop short of the true end.
function blockAfter(src, marker, open, close) {
  const from = src.indexOf(marker)
  if (from === -1) return null
  let i = src.indexOf(open, from)
  if (i === -1) return null
  let depth = 0
  for (let j = i; j < src.length; j++) {
    if (src[j] === open) depth++
    else if (src[j] === close && --depth === 0) return src.slice(i + 1, j)
  }
  return null
}

// Comments are not code. Asserting against raw source lets a line that only
// *mentions* setAttribute('data-cf-beacon') satisfy a test about the attribute
// actually being set, which is how a beacon that reports nothing ships green.
function codeOnly(src) {
  return src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
}

describe('Cloudflare Web Analytics beacon', () => {
  // The beacon is site-wide config with no runtime signal when it breaks: a
  // blanked token, a token that never reaches the data-cf-beacon attribute, or
  // an unguarded script all still build, render, and look fine in a browser.
  // The only symptom is an empty (or double-counted) dashboard weeks later.
  const base = readFileSync(resolve(ROOT, 'src/layouts/Base.astro'), 'utf-8')
  const BEACON_HOST = 'static.cloudflareinsights.com'

  // The `{CF_BEACON_TOKEN && (...)}` expression only, so nothing below can be
  // satisfied by the marapulse widget block above it, which carries the same
  // ?embed=1 guard.
  const beaconBlock = codeOnly(blockAfter(base, '{CF_BEACON_TOKEN &&', '(', ')') ?? '')

  test('Base.astro ships a real, non-placeholder beacon token', () => {
    const token = base.match(/const CF_BEACON_TOKEN = '([^']*)'/)
    expect(token, 'CF_BEACON_TOKEN is gone from Base.astro — no page reports a view').not.toBeNull()
    // Cloudflare site tags are 32 lowercase hex chars. Anything else is a
    // placeholder or a truncated paste, and the beacon 404s the token silently.
    expect(token[1], `CF_BEACON_TOKEN is not a Cloudflare site tag: "${token[1]}"`).toMatch(/^[0-9a-f]{32}$/)
    expect(beaconBlock, 'no beacon script block in Base.astro').toContain(BEACON_HOST)
    // The token has to travel in the attribute the beacon reads. Anchored to
    // the setAttribute call: a renamed attribute loads a beacon that reports
    // nothing, because its [data-cf-beacon] fallback finds no token.
    expect(beaconBlock, 'beacon script never calls setAttribute(\'data-cf-beacon\', ...)').toMatch(
      /setAttribute\(\s*'data-cf-beacon',\s*JSON\.stringify\(\{\s*token:\s*CF_BEACON_TOKEN\b/
    )
  })

  test('the beacon is skipped under ?embed=1', () => {
    // Blog posts iframe tool pages with ?embed=1 while the post itself already
    // loads the beacon. Without this guard every embedded post counts twice,
    // and the inflated numbers are indistinguishable from real traffic. The
    // check reads the class the head script sets at parse time: hash-state.js
    // rewrites the URL to a bare pathname when tool state is cleared, so
    // re-reading ?embed=1 at load time can miss it.
    // Read the guard's BODY, not the text after it: an index comparison stays
    // green when the guard is closed early and the injection left outside it.
    const guarded = blockAfter(beaconBlock, "classList.contains('embed')", '{', '}')
    expect(guarded, 'beacon injection is not inside an ?embed=1 guard').not.toBeNull()
    expect(guarded, 'beacon src is set outside the embed guard').toContain(BEACON_HOST)
    expect(guarded, 'beacon is appended outside the embed guard').toContain('appendChild')
  })

  test('SPA page-view monitoring stays off', () => {
    // Cloudflare defaults SPA monitoring ON and mints a page view on every
    // same-document navigate, with no same-URL dedupe. hash-state.js calls
    // history.replaceState on a 300ms input debounce across ~54 tools, so
    // without this flag typing in one textarea reports 10-40 page views.
    // Measured against the real beacon: 3 replaceState calls = 4 views
    // without spa:'false', 1 with it.
    expect(beaconBlock, "beacon config is missing spa:'false' — URL-state tools will self-inflate").toMatch(
      /spa:\s*'false'/
    )
  })

  test('the beacon waits for load instead of racing the LCP', () => {
    // 30 KB from a fourth origin. Injected at parse time it competes with the
    // fonts and CSS that decide LCP on 2000+ SEO-funded pages; the beacon's
    // own observers use buffered:true, so waiting costs no metrics.
    const onLoad = blockAfter(beaconBlock, "addEventListener('load'", '{', '}')
    expect(onLoad, 'beacon is injected at parse time, not on load').not.toBeNull()
    expect(onLoad, 'beacon injection sits outside the load handler').toContain(BEACON_HOST)
  })

  test.skipIf(!existsSync(LLMS_PATH))('running a beacon keeps the privacy copy and llms.txt honest', () => {
    // Both documents used to state flatly that the site runs no analytics.
    // Shipping a beacon while either still says that is a false privacy claim,
    // and llms.txt is generated — editing the generator without re-running
    // `npm run gen:llms` leaves the published file asserting the old text.
    const privacy = readFileSync(resolve(ROOT, 'src/pages/privacy.astro'), 'utf-8')
    expect(privacy, 'privacy policy does not disclose Cloudflare Web Analytics').toContain('Cloudflare Web Analytics')
    // Broad on purpose: any phrasing of "we run no analytics" is now false, not
    // just the one sentence that happened to be there when the beacon landed.
    expect(privacy, 'privacy policy still claims the site runs no analytics').not.toMatch(
      /no analytics|(do not|don.t) (run|use) analytics|we do not track/i
    )

    const gen = readFileSync(resolve(ROOT, 'scripts/gen-llms.mjs'), 'utf-8')
    const about = gen.match(/lines\.push\('(maratool is a free[^']+)'\)/)
    expect(about, 'gen-llms.mjs no longer emits an About paragraph').not.toBeNull()
    expect(about[1], 'the generated About paragraph still claims no analytics').not.toMatch(/no analytics/i)
    const llms = readFileSync(LLMS_PATH, 'utf-8')
    for (const copy of [privacy, llms]) {
      expect(copy).toContain('Google Analytics 4')
      expect(copy).toContain('first-party')
    }
    expect(llms.includes(about[1]), 'public/llms.txt is stale — run `npm run gen:llms` and commit it').toBe(true)
  })

  // Source-level checks cannot see what Astro emits. This repo has shipped a
  // silently-dead script tag before (see the bundling invariant above), and the
  // beacon spent months collecting nothing for exactly that class of reason.
  const DIST_INDEX = resolve(ROOT, 'dist/index.html')
  test.skipIf(!existsSync(DIST_INDEX))('the beacon survives the build', () => {
    const html = readFileSync(DIST_INDEX, 'utf-8')
    expect(html, 'built HTML has no beacon').toContain(BEACON_HOST)
    expect(html, 'built HTML carries no beacon token').toMatch(/CF_BEACON_TOKEN\s*=\s*"[0-9a-f]{32}"/)
  })
})

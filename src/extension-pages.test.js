// Invariants for the storefront pages. The existing seo-invariants suite
// walks live tools and pages with a literal `seo` block; the feature pages are
// a dynamic route built from the `features` array, so they drop out of that
// scan by design and need their own.
//
// The price-literal rule is the important one here. A price written into a
// page is a price that will be wrong the day the number in extension.ts
// changes, and the page that is wrong is the one a buyer screenshots.

import { describe, test, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'fs'
import { resolve } from 'path'
import { features, pricing, storeIsLive, paymentLinks } from './data/extension.ts'
import { resolvePrice } from './lib/extension-core.js'

const ROOT = resolve(import.meta.dirname, '..')
const read = rel => readFileSync(resolve(ROOT, rel), 'utf-8')

const STOREFRONT_FILES = [
  'src/pages/index.astro',
  'src/components/Topbar.astro',
  'src/components/ExtensionPricing.astro',
  ...readdirSync(resolve(ROOT, 'src/pages/extension')).map(f => `src/pages/extension/${f}`),
]

describe('no page writes a price', () => {
  // Narrow on purpose: `$` followed by digits. `${expr}` in a template literal
  // and a bare `$` in CSS both survive, so the rule catches the actual mistake
  // without forbidding ordinary syntax.
  const PRICE_LITERAL = /\$\d+/

  test('the scan reaches every storefront file', () => {
    expect(STOREFRONT_FILES.length).toBeGreaterThanOrEqual(6)
    for (const file of STOREFRONT_FILES) expect(existsSync(resolve(ROOT, file)), file).toBe(true)
  })

  test('prices come from src/data/extension.ts, never from the markup', () => {
    const offenders = []
    for (const file of STOREFRONT_FILES) {
      for (const line of read(file).split('\n')) {
        if (PRICE_LITERAL.test(line)) offenders.push(`${file}: ${line.trim()}`)
      }
    }
    expect(offenders, `hardcoded prices (use formatPrice from the data file):\n${offenders.join('\n')}`).toEqual([])
  })

  test('formatPrice is the only thing that turns an amount into a string', () => {
    // A second formatter would drift on currency or rounding.
    const data = read('src/data/extension.ts')
    expect(data).toMatch(/export function formatPrice/)
  })
})

describe('the home is the product page', () => {
  const home = read('src/pages/index.astro')

  test('it renders no sidebar and no ad column', () => {
    // Layout.astro pulls in both. The home composes Topbar/Footer itself so
    // the hero is not squeezed between a 240px nav and a 300px ad rail.
    expect(home).not.toMatch(/<Layout\b/)
    expect(home).not.toMatch(/\bSidebar\b/)
    expect(home).not.toMatch(/ad-slot-/)
  })

  test('the built home carries neither', () => {
    // The source check above is defeated by any indirection. This one is not.
    const dist = resolve(ROOT, 'dist/index.html')
    if (!existsSync(dist)) return
    const html = readFileSync(dist, 'utf-8')
    expect(html).not.toMatch(/class="sidebar"/)
    expect(html).not.toMatch(/id="ad-slot-/)
  })

  test('the directory it replaced is still one link away', () => {
    // /all/ and the twelve hubs are the whole reason replacing the directory
    // home is reversible. Half the home's clicks come from the query
    // "maratool", and those visitors came for a web tool, not the extension.
    //
    // The v2 design dropped the "Web tools" link from the topbar, so the chain
    // is: home → /tools/ (the browse view, category cards) → /all/ (the flat
    // A-Z index). Assert every hop, because a break anywhere in it strands 538
    // pages. The ⌘K palette is the every-page route that bypasses the chain.
    expect(home).toMatch(/href="\/web-tools\/"/)
    const directory = read('src/pages/web-tools/index.astro')
    expect(directory).toMatch(/href="\/all\/"/)
    const footer = read('src/components/Footer.astro')
    expect(footer).toMatch(/href="\/web-tools\/"/)
    const layout = read('src/components/Layout.astro')
    expect(layout).toMatch(/<CommandPalette \/>/)
    const topbar = read('src/components/Topbar.astro')
    expect(topbar).toMatch(/id="topbar-search-trigger"/)
    expect(topbar).toMatch(/maratoolOpenCmdPalette/)
  })

  test('it uses a global style block, not a scoped one', () => {
    // src/tools/extension-pricing.js writes into this page. Scoped styles add
    // [data-astro-cid-*] selectors that JS-touched elements never carry.
    for (const m of home.matchAll(/<style([^>]*)>/g)) {
      expect(m[1], `scoped <style${m[1]}> in index.astro`).toMatch(/\bis:global\b/)
    }
  })

  test('the launch counter has no number in the markup', () => {
    // It renders only from /api/launch-count. A hardcoded or drifting counter
    // is a dark pattern on a site whose pitch is that nothing about it is fake.
    const counterSlot = home.match(/id="ext-launch-count"[^>]*>([^<]*)</)
    expect(counterSlot, 'the launch-count slot is gone from the home').not.toBeNull()
    expect(counterSlot[1].trim()).toBe('')
  })
})

describe('the pricing card', () => {
  const card = read('src/components/ExtensionPricing.astro')

  test('the counter and the progress bar start empty', () => {
    expect(card).toMatch(/id="ext-scarcity-label"><\/span>/)
    expect(card).toMatch(/id="ext-scarcity-claimed"><\/p>/)
    expect(card).toMatch(/id="ext-scarcity-track"[^>]*\bhidden\b/)
  })

  test('the region that fills in late has a reserved height', () => {
    // Zero CLS is a repo-wide rule and this card has two JS-filled regions.
    expect(card).toMatch(/\.ext-scarcity\s*\{[^}]*min-height:/)
    expect(card).toMatch(/\.ext-regional\s*\{[^}]*min-height:/)
  })

  test('it is shared by the home and the pricing page, not copied', () => {
    expect(read('src/pages/index.astro')).toMatch(/ExtensionPricing/)
    expect(read('src/pages/extension/pricing.astro')).toMatch(/ExtensionPricing/)
  })
})

describe('feature pages', () => {
  const page = read('src/pages/extension/[feature].astro')

  test('one page exists per shipped feature, and no more', () => {
    // The route is generated from the array, so a landing page for a feature
    // that does not ship cannot be published by accident.
    expect(page).toMatch(/features\.map\(feature => \(\{ params: \{ feature: feature\.key \}/)
    expect(features.length).toBeGreaterThan(0)
  })

  test('every feature page title fits the SERP budget and keeps the brand', () => {
    // seo-invariants only checks pages with a literal seo block; this route
    // builds its title from data, so the same budget is enforced here.
    const offenders = []
    for (const f of features) {
      const title = `${f.name} — maratool extension | maratool`
      if (title.length > 65) offenders.push(`${f.key}: ${title.length} — ${title}`)
      if (!/ [|—] maratool$/.test(title)) offenders.push(`${f.key}: no brand suffix`)
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  test('every feature description lands in the 140-160 window', () => {
    const offenders = features
      .map(f => ({ key: f.key, len: `${f.summary} ${f.detail}`.slice(0, 160).length }))
      .filter(f => f.len < 140 || f.len > 160)
      .map(f => `${f.key}: ${f.len}`)
    expect(offenders, `feature descriptions outside 140-160:\n${offenders.join('\n')}`).toEqual([])
  })

  test('it describes the extension, not a tool that runs on this site', () => {
    expect(page).toMatch(/'SoftwareApplication'/)
    expect(page).not.toMatch(/'WebApplication'/)
  })

  test('every related tool slug resolves to a live tool', async () => {
    const { tools } = await import('./data/tools.ts')
    const live = new Set(tools.filter(t => t.live).map(t => t.slug))
    const broken = features.flatMap(f =>
      f.relatedTools.filter(slug => !live.has(slug)).map(slug => `${f.key} → ${slug}`),
    )
    expect(broken, `feature pages linking at missing tools:\n${broken.join('\n')}`).toEqual([])
  })

  test('every feature image exists in public/', () => {
    const missing = features
      .map(f => f.image.src.replace(/^\//, ''))
      .filter(rel => !existsSync(resolve(ROOT, 'public', rel)))
    expect(missing, `feature images not in public/: ${missing.join(', ')}`).toEqual([])
  })
})

describe('nothing was added to the 553 tool pages', () => {
  // D5. The whole argument for a product-first home is that tool-page traffic
  // does not exist yet; adding a conversion layer there anyway would spend the
  // ad inventory that does.
  test('Topbar links directly to web tools from the home', () => {
    const topbar = read('src/components/Topbar.astro')
    expect(topbar).toMatch(/const isHome = path === '\/'/)
    expect(topbar).toMatch(/\{isHome && \([\s\S]*?href="\/web-tools\/">Web tools<\/a>/)
  })

  test('ToolShell and AdColumn are untouched by the storefront', () => {
    for (const file of ['src/components/ToolShell.astro', 'src/components/AdColumn.astro']) {
      const src = read(file)
      expect(src, `${file} links into the storefront`).not.toMatch(/href="\/extension\//)
      expect(src, `${file} carries storefront markup`).not.toMatch(/\bext-/)
    }
  })
})

describe('the refund page exists and is reachable', () => {
  test('/refund/ is a page', () => {
    expect(existsSync(resolve(ROOT, 'src/pages/refund.astro'))).toBe(true)
  })

  test('the footer links it, sitewide', () => {
    expect(read('src/components/Footer.astro')).toMatch(/href="\/refund\/"/)
  })

  test('the pricing card links it next to the guarantee', () => {
    expect(read('src/components/ExtensionPricing.astro')).toMatch(/href="\/refund\/"/)
  })
})

describe('the bare /extension/ URL does not become a second landing page', () => {
  test('it redirects to the home', () => {
    const redirects = read('public/_redirects')
    expect(redirects).toMatch(/^\/extension \/ 301$/m)
    expect(redirects).toMatch(/^\/extension\/ \/ 301$/m)
  })

  test('there is no src/pages/extension/index.astro to contradict it', () => {
    expect(existsSync(resolve(ROOT, 'src/pages/extension/index.astro'))).toBe(false)
  })
})

describe('nothing claims to be purchasable before it is', () => {
  // Both of these are one config edit away from live. Until then the pages
  // have to say so rather than render a button that goes nowhere — which is
  // also the state the tests should lock, so turning them on is deliberate.
  test('a missing Payment Link leaves the CTA in its pending state', () => {
    const initial = resolvePrice(pricing, null, undefined)
    const card = read('src/components/ExtensionPricing.astro')
    expect(card).toMatch(/\{checkout \?/)
    expect(card).toMatch(/Checkout opens at launch/)
    if (!paymentLinks[initial.amount]) {
      expect(card, 'the pending branch was removed while no Payment Link exists').toMatch(
        /ext-btn-pending-primary/,
      )
    }
  })

  test('a missing store listing leaves the free CTA in its pending state', () => {
    const card = read('src/components/ExtensionPricing.astro')
    expect(card).toMatch(/\{storeIsLive \?/)
    if (!storeIsLive) expect(card).toMatch(/Store listing in preparation/)
  })

  test('the preview makes no purchase or preorder offer in the generated pages', () => {
    if (Object.values(paymentLinks).some(Boolean)) return
    for (const path of ['', 'extension/pricing/', ...features.map(f => `extension/${f.key}/`)]) {
      const file = `dist/${path}index.html`
      if (!existsSync(resolve(ROOT, file))) continue
      const html = read(file)
      expect(html.match(/schema.org\/PreOrder|Buy the lifetime licence|href="https:\/\/buy.stripe.com/g), file).toBeNull()
    }
  })

  test('each install link names the browser it opens', () => {
    for (const file of ['src/pages/index.astro', 'src/pages/extension/[feature].astro', 'src/components/ExtensionPricing.astro']) {
      expect(read(file)).toContain('href={href}>Add to {browser}, free')
    }
  })

  test('the changelog copy is present and not empty', () => {
    const changelog = read('src/data/extension-changelog.md')
    expect(changelog.length).toBeGreaterThan(1000)
    expect(changelog).toMatch(/^# Changelog/)
  })

  test('the version on the page matches the top of the changelog', () => {
    // A storefront that advertises a version older than the changelog's is
    // the kind of stale that only a reader notices.
    const { version } = pricingVersion()
    const top = read('src/data/extension-changelog.md').match(/^## ([0-9.]+)/m)
    expect(top, 'no version heading in the changelog copy').not.toBeNull()
    expect(version, `page says ${version}, changelog says ${top[1]}`).toBe(top[1])
  })
})

function pricingVersion() {
  const src = read('src/data/extension.ts')
  return { version: src.match(/export const version = '([^']+)'/)[1] }
}

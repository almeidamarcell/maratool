import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'
import { createPageLastModResolver } from './scripts/lib/git-lastmod.mjs'
import { loadTools } from './scripts/lib/load-tools.mjs'
import { publicFolderIndex } from './scripts/lib/public-folder-index.mjs'

// Staged sitemap release. Every large drop this project made (131 pages on
// 18/May, 235 on 23/May, 101 on 24/Jul) was followed by the indexed-page count
// falling, so the catalog ships complete while the sitemap grows in small
// waves. A tool with `sitemapFrom` in the future is built, linked and fully
// usable — it just is not advertised to crawlers yet.
const TODAY = new Date().toISOString().split('T')[0]
const heldBackSlugs = new Set(
  loadTools({ caller: 'astro.config' })
    .filter(t => t.live && t.sitemapFrom && t.sitemapFrom > TODAY)
    .map(t => t.slug),
)
if (heldBackSlugs.size) {
  console.log(
    `[sitemap] ${heldBackSlugs.size} tool page(s) held back until their sitemapFrom date; ` +
    'the pages themselves are still built and navigable.',
  )
}

const CATEGORY_PAGES = [
  '/converter/', '/pdf/', '/text/', '/image/', '/color/', '/developer/', '/marketing/', '/health/', '/mockup/',
]
const SUBCATEGORY_RE = /\/(converter|pdf|text|image|color|developer|marketing|health|mockup)\/[^/]+\/$/

// Single git pass shared across all sitemap entries (was one `git log -1`
// subprocess per URL — ~900 spawns per build), layered over the committed
// src/data/page-lastmod.json so the deploy build — a shallow clone with no
// usable git history — still emits real per-page dates instead of stamping
// every URL with the build date.
const pageLastMod = createPageLastModResolver(process.cwd())

function getPageLastMod(url) {
  return pageLastMod(new URL(url).pathname)
}

export default defineConfig({
  vite: {
    assetsInclude: ['**/*.wasm'],
    // Serves public/hp-calculators/<page>/index.html at <page>/ in `astro dev`.
    plugins: [publicFolderIndex('/hp-calculators/')],
  },
  output: 'static',
  // No adapter needed — output is pure static HTML served directly by
  // Cloudflare Pages. The @astrojs/cloudflare adapter generated a
  // _worker.js + _routes.json that returned 500 on /compare/* because
  // nested dynamic routes (compare/[category]/[pair].astro) were not
  // properly excluded from worker routing.
  site: 'https://maratool.com',
  integrations: [
    sitemap({
      // Drops held-back tool pages and their blog posts from sitemap.xml only.
      // Nothing here affects what gets built or what the sidebar links to.
      // /extension/license/ is noindex — a page in the sitemap that tells
      // Google not to index it is a contradiction GSC reports back as an error.
      filter(page) {
        if (new URL(page).pathname === '/extension/license/') return false
        const slug = new URL(page).pathname.replace(/^\/(?:blog\/|web-tools\/)?/, '').replace(/\/$/, '')
        return !heldBackSlugs.has(slug)
      },
      serialize(item) {
        const url = item.url
        const lastmod = getPageLastMod(url)

        // Homepage
        if (url === 'https://maratool.com/') {
          return { ...item, priority: 1.0, lastmod }
        }

        // Category landing pages
        if (CATEGORY_PAGES.some(p => url.endsWith(p))) {
          return { ...item, priority: 0.9, lastmod }
        }

        // Subcategory pages (e.g. /developer/crypto/)
        if (SUBCATEGORY_RE.test(url)) {
          return { ...item, priority: 0.85, lastmod }
        }

        // Blog index
        if (url.endsWith('/blog/')) {
          return { ...item, priority: 0.8, lastmod }
        }

        // Blog posts
        if (url.includes('/blog/')) {
          return { ...item, priority: 0.7, lastmod }
        }

        // Contact, About
        if (url.endsWith('/contact/') || url.endsWith('/about/')) {
          return { ...item, priority: 0.4, lastmod }
        }

        // All tool pages — default
        return { ...item, priority: 0.8, lastmod }
      },
    }),
  ],
})

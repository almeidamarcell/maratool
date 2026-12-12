import { describe, expect, test } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import worker from '../public/_worker.js'
import { tools, toolUrl } from './data/tools.ts'

const root = resolve(import.meta.dirname, '..')
const read = file => readFileSync(resolve(root, file), 'utf8')
const live = tools.filter(t => t.live)
const slugs = new Set(live.map(t => t.slug))
const rules = read('public/_redirects').split('\n').map(s => s.trim())
  .filter(s => s && !s.startsWith('#')).map(s => s.split(/\s+/))

describe('web tool route migration', () => {
  test('redirects every old tool URL, with and without a trailing slash', () => {
    const redirects = new Map(rules.map(([from, to, status]) => [from, { to, status }]))
    for (const tool of live) for (const from of [`/${tool.slug}`, `/${tool.slug}/`]) {
      expect(redirects.get(from), from).toEqual({ to: toolUrl(tool.slug), status: '301' })
    }
    expect(redirects.has('/exercises/*')).toBe(false)
  })

  test.each(['barbell-squat', 'muscle/chest/', 'category/strength/2', 'licenses/'])(
    'migrates exercise page %s with its query string', async path => {
      const url = 'https://maratool.com/exercises/' + path + '?embed=1'
      const res = await worker.fetch(new Request(url), {})
      expect(res.status).toBe(301)
      expect(res.headers.get('location')).toBe(
        'https://maratool.com/web-tools/exercises/' + path.replace(/\/?$/, '/') + '?embed=1',
      )
    },
  )

  test('keeps exercise search, photos, illustrations and credits on their original paths', async () => {
    const ASSETS = { fetch: req => new Response(req.url) }
    for (const file of ['browse-index.json', 'NOTICE.md', 'photos/Barbell_Squat__0.jpg', 'svg/0001-tension.svg']) {
      const url = 'https://maratool.com/exercises/' + file
      const res = await worker.fetch(new Request(url), { ASSETS })
      expect(await res.text()).toBe(url)
    }
  })

  test('static redirects precede wildcards and fit the separate Pages limits', () => {
    let dynamic = 0
    let literals = 0
    for (const [source] of rules) {
      if (/[*:]/.test(source)) dynamic++
      else {
        expect(dynamic, `static redirect after wildcard: ${source}`).toBe(0)
        literals++
      }
    }
    expect(literals).toBeLessThanOrEqual(2000)
    expect(dynamic).toBeLessThanOrEqual(100)
  })

  test('LLM citations use the new canonical routes', () => {
    const llms = read('public/llms.txt')
    for (const tool of live) expect(llms).toContain(`https://maratool.com${toolUrl(tool.slug)}`)
  })
})

describe.skipIf(!existsSync(resolve(root, 'dist/web-tools/jwt-decoder/index.html')))('built route metadata', () => {
  test('tools are built and structured URLs never point back at a migrated root route', () => {
    const stale = []
    for (const tool of live) {
      const html = read(`dist/web-tools/${tool.slug}/index.html`)
      for (const match of html.matchAll(/https:\/\/maratool\.com\/([a-z0-9-]+)(?=[/"'?#<\s]|$)/g)) {
        if (slugs.has(match[1])) stale.push(`${tool.slug}: ${match[0]}`)
      }
    }
    expect(stale).toEqual([])
  })

  test('clinical pages retain their stylesheet and tool metadata', () => {
    const html = read('dist/web-tools/apgar-score/index.html')
    expect(html).toContain('/styles/health-tools.css?v=')
    expect(html).toContain('https://maratool.com/og/health.png')
    expect(html).toMatch(/"dateModified":"\d{4}-\d{2}-\d{2}"/)
    expect(read('dist/web-tools/jwt-decoder/index.html')).toMatch(/"dateModified":"\d{4}-\d{2}-\d{2}"/)
  })

  test('future sitemap waves stay excluded after moving routes', () => {
    const sitemap = read('dist/sitemap-0.xml')
    const today = new Date().toISOString().slice(0, 10)
    for (const tool of live.filter(t => t.sitemapFrom && t.sitemapFrom > today)) {
      expect(sitemap).not.toContain(`<loc>https://maratool.com${toolUrl(tool.slug)}</loc>`)
      expect(sitemap).not.toContain(`<loc>https://maratool.com/blog/${tool.slug}/</loc>`)
    }
    expect(sitemap).not.toContain('<loc>https://maratool.com/extension/license/</loc>')
  })
})

// Run against a local Cloudflare Pages preview. Astro preview alone does not
// apply _redirects or execute _worker.js.
import assert from 'node:assert/strict'
import { loadTools } from './lib/load-tools.mjs'

const base = new URL(process.argv[2] || 'http://127.0.0.1:8793/')
const tools = loadTools().filter(t => t.live)

async function check(path, status = 200, method = 'HEAD') {
  const response = await fetch(new URL(path, base), {
    redirect: 'manual', method, signal: AbortSignal.timeout(10000),
  })
  assert.equal(response.status, status, path + ' returned ' + response.status)
  return response
}

async function moved(path, target) {
  const response = await check(path, 301)
  assert.equal(new URL(response.headers.get('location'), base).href, new URL(target, base).href, path)
}

const queue = [...tools]
async function checkTools() {
  while (queue.length) {
    const { slug } = queue.pop()
    const target = '/web-tools/' + slug + '/'
    await moved('/' + slug, target)
    await moved('/' + slug + '/', target)
    await check(target)
  }
}
await Promise.all(Array.from({ length: 6 }, checkTools))
console.log(`Verified ${tools.length * 2} redirects and ${tools.length} destinations`)

for (const path of ['/', '/web-tools/', '/extension/pricing/', '/extension/changelog/',
  '/extension/license/', '/refund/', '/sitemap-index.xml', '/hp-calculators/hp12c/',
  '/hp-calculators/hp15c/', '/vendor/heic-to.js']) await check(path)

const index = await (await check('/exercises/browse-index.json', 200, 'GET')).json()
assert.ok(index.length > 0)
for (const kind of ['photo', 'vector']) {
  const item = index.find(ex => ex.mediaKind === kind)
  assert.ok(item?.media, kind)
  const media = await check(item.media)
  assert.match(media.headers.get('content-type'), /^image\//)
}
for (const path of ['/exercises/' + index[0].slug + '/', '/exercises/category/strength/2/', '/jwt-decoder/']) {
  const target = '/web-tools' + path + '?embed=1'
  await moved(path + '?embed=1', target)
  const embed = await check(target)
  assert.equal(embed.headers.has('x-frame-options'), false)
  assert.match(embed.headers.get('content-security-policy'), /frame-ancestors \*/)
}
const geo = await check('/api/geo', 200, 'GET')
assert.match(geo.headers.get('cache-control'), /no-store/)
assert.ok([1, 2, 3].includes((await geo.json()).band))
console.log('Verified storefront, calculator frames, exercise assets, embeds and regional pricing API')

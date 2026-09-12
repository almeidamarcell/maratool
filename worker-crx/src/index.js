/**
 * Cloudflare Worker: extension archive proxy for maratool.com
 *
 * Extension stores send no CORS headers, so a browser cannot fetch a packed
 * extension directly. This resolves a store ID to a download URL, streams the
 * bytes back, and adds the CORS header the browser needs.
 *
 * Routes:
 *   GET /api/crx?id=<32-char id>&store=chrome|edge   → stream the extension
 *   GET /api/crx?url=<https url on the allowlist>    → stream that archive
 *   GET /health                                      → health check
 *
 * Deliberately not an open proxy: only the extension stores and GitHub release
 * assets are reachable. Anyone who needs to inspect something else drops the
 * file into the page, which never touches this worker at all.
 */

const MAX_BYTES = 48 * 1024 * 1024
const RATE_LIMIT_WINDOW = 60_000
const RATE_LIMIT_MAX = 20

// The version the Chrome update endpoint is told to expect. It lives here so
// bumping it is a worker deploy and never a site rebuild.
const PRODVERSION = '131.0.0.0'

const EXTENSION_ID = /^[a-p]{32}$/

const ALLOWED_HOSTS = new Set([
  'clients2.google.com',
  'clients2.googleusercontent.com',
  'edge.microsoft.com',
  'addons.mozilla.org',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
])

const ALLOWED_SUFFIXES = ['.gvt1.com', '.googleusercontent.com', '.deploy.static.microsoft']

const rateLimitMap = new Map()

function isRateLimited(ip) {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now - entry.start > RATE_LIMIT_WINDOW) {
    rateLimitMap.set(ip, { start: now, count: 1 })
    return false
  }
  entry.count++
  return entry.count > RATE_LIMIT_MAX
}

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || 'https://maratool.com',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }
}

function errorResponse(message, status, env) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(env) },
  })
}

function hostAllowed(url) {
  if (url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  if (ALLOWED_HOSTS.has(host)) return true
  if (host === 'github.com') return /^\/[^/]+\/[^/]+\/releases\/download\//.test(url.pathname)
  return ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

function storeUrl(store, id) {
  const x = `id%3D${id}%26installsource%3Dondemand%26uc`
  if (store === 'edge') {
    return `https://edge.microsoft.com/extensionwebstorebase/v1/crx?response=redirect&x=${x}`
  }
  return 'https://clients2.google.com/service/update2/crx' +
    `?response=redirect&acceptformat=crx2,crx3&prodversion=${PRODVERSION}&x=${x}`
}

function looksLikeArchive(prefix) {
  // 'Cr24' or 'PK'. Anything else is a store error page or a login redirect
  // dressed as a download, and it is far kinder to say so here than to hand
  // the browser HTML and let the parser call it a corrupt archive.
  if (prefix.length < 2) return false
  if (prefix[0] === 0x50 && prefix[1] === 0x4b) return true
  return prefix.length >= 4 && prefix[0] === 0x43 && prefix[1] === 0x72 &&
    prefix[2] === 0x32 && prefix[3] === 0x34
}

// Streams the upstream body through a size cap and a magic-byte check, so an
// oversized or bogus response is cut off rather than buffered whole.
function guardBody(body) {
  let total = 0
  let prefix = new Uint8Array(0)
  let verified = false

  return body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        total += chunk.byteLength
        if (total > MAX_BYTES) {
          controller.error(new Error('too-large'))
          return
        }
        if (!verified) {
          const merged = new Uint8Array(prefix.length + chunk.byteLength)
          merged.set(prefix, 0)
          merged.set(chunk, prefix.length)
          prefix = merged
          if (prefix.length < 4) return
          verified = true
          if (!looksLikeArchive(prefix)) {
            controller.error(new Error('not-archive'))
            return
          }
          controller.enqueue(prefix)
          return
        }
        controller.enqueue(chunk)
      },
      flush(controller) {
        if (!verified && prefix.length) {
          if (!looksLikeArchive(prefix)) {
            controller.error(new Error('not-archive'))
            return
          }
          controller.enqueue(prefix)
        }
      },
    }),
  )
}

async function handleCrx(request, env, ctx) {
  const params = new URL(request.url).searchParams
  const id = params.get('id')
  const direct = params.get('url')
  let target

  if (id) {
    if (!EXTENSION_ID.test(id)) return errorResponse('That is not a valid extension ID.', 400, env)
    const store = params.get('store') === 'edge' ? 'edge' : 'chrome'
    target = storeUrl(store, id)
  } else if (direct) {
    let parsed
    try {
      parsed = new URL(direct)
    } catch (e) {
      return errorResponse('That URL could not be read.', 400, env)
    }
    if (!hostAllowed(parsed)) {
      return errorResponse(
        'This proxy only fetches from the extension stores and GitHub release assets. Download the file and drop it into the page instead.',
        403,
        env,
      )
    }
    target = parsed.href
  } else {
    return errorResponse('Pass either an extension ID or a URL.', 400, env)
  }

  // Extension builds are immutable per version, so a cache hit here is free.
  const cacheKey = new Request(target, { method: 'GET' })
  const cache = caches.default
  const cached = await cache.match(cacheKey)
  if (cached) {
    const headers = new Headers(cached.headers)
    for (const [k, v] of Object.entries(corsHeaders(env))) headers.set(k, v)
    headers.set('X-Proxy-Cache', 'hit')
    return new Response(cached.body, { status: 200, headers })
  }

  let upstream
  try {
    upstream = await fetch(target, {
      redirect: 'follow',
      headers: { 'User-Agent': 'maratool-crx-viewer' },
    })
  } catch (e) {
    return errorResponse('The store could not be reached. Try again, or download the file and drop it in.', 502, env)
  }

  if (upstream.status === 404) {
    return errorResponse('The store has no extension with that ID.', 404, env)
  }
  if (!upstream.ok) {
    return errorResponse(`The store answered with ${upstream.status}.`, 502, env)
  }

  // A delisted extension gets a 200 with no body at all rather than a 404, so
  // the missing body is the signal that the ID is gone. Without this the null
  // body reaches the stream guard and the worker answers 500.
  if (!upstream.body || upstream.status === 204) {
    return errorResponse(
      'The store returned nothing for that ID. The extension is probably delisted or no longer available for download.',
      404,
      env,
    )
  }

  const declared = Number(upstream.headers.get('Content-Length') || 0)
  if (declared > MAX_BYTES) {
    return errorResponse(
      'That extension is larger than this proxy will fetch. Download it and drop it into the page.',
      413,
      env,
    )
  }

  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'public, max-age=86400',
    ...corsHeaders(env),
  })

  const [toClient, toCache] = guardBody(upstream.body).tee()
  ctx.waitUntil(cache.put(cacheKey, new Response(toCache, { headers: new Headers(headers) })))
  return new Response(toClient, { status: 200, headers })
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (url.pathname === '/health') {
      return new Response('ok', { headers: corsHeaders(env) })
    }
    if (url.pathname !== '/api/crx') {
      return errorResponse('Not found.', 404, env)
    }
    if (request.method !== 'GET') {
      return errorResponse('Use GET.', 405, env)
    }

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
    if (isRateLimited(ip)) {
      return errorResponse('Too many requests. Wait a minute, or drop the file in directly.', 429, env)
    }

    return handleCrx(request, env, ctx)
  },
}

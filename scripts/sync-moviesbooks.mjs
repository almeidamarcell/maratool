#!/usr/bin/env node
// Snapshot moviesbooks.com's saga pages into src/data/moviesbooks.json.
//
// The "What book is this movie based on?" tool (/what-book-is-this-movie-based-on)
// runs entirely from this committed snapshot: no request to moviesbooks.com
// happens at build time or in the browser. Re-run by hand when MoviesBooks
// publishes new sagas:  node scripts/sync-moviesbooks.mjs
//
// Source of truth is the schema.org JSON-LD on each saga page (BookSeries.hasPart
// for the reading order, Movie/TVSeries.isBasedOn for each adaptation) plus the
// first FAQ answer on each movie page, which is the one-line human answer.

import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const ORIGIN = 'https://moviesbooks.com'
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/data/moviesbooks.json')
const UA = 'maratool-sync/1.0 (+https://maratool.com)'

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

function jsonLd(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
  return blocks.flatMap((m) => {
    const data = JSON.parse(m[1])
    return data['@graph'] ?? [data]
  })
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"')

async function main() {
  const sitemap = await get(`${ORIGIN}/sitemap.xml`)
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  const sagaUrls = locs.filter((u) => /\/sagas\/[^/]+\/$/.test(u))

  const sagas = []
  const movies = []

  for (const url of sagaUrls) {
    const nodes = jsonLd(await get(url))
    const series = nodes.find((n) => n['@type'] === 'BookSeries')
    if (!series) { console.warn(`no BookSeries on ${url}, skipped`); continue }
    const slug = url.split('/').filter(Boolean).pop()
    const books = (series.hasPart ?? []).map((b) => ({
      position: b.position,
      title: decode(b.name),
      year: b.datePublished ?? null,
      author: decode(b.author?.name ?? series.author?.name ?? ''),
    }))
    const faq = nodes.find((n) => n['@type'] === 'FAQPage')
    const order = faq?.mainEntity?.[0]?.acceptedAnswer?.text ?? ''
    sagas.push({
      slug,
      name: decode(series.name),
      author: decode(series.author?.name ?? ''),
      authorUrl: series.author?.url ?? null,
      url,
      readingOrder: decode(order),
      books,
    })

    for (const n of nodes) {
      if (n['@type'] !== 'Movie' && n['@type'] !== 'TVSeries') continue
      movies.push({
        slug: n.url.split('/').filter(Boolean).pop(),
        title: decode(n.name),
        type: n['@type'] === 'TVSeries' ? 'series' : 'movie',
        url: n.url,
        saga: slug,
        book: n.isBasedOn ? decode(n.isBasedOn.name) : null,
        bookYear: n.isBasedOn?.datePublished ?? null,
        author: n.isBasedOn?.author ? decode(n.isBasedOn.author.name) : null,
      })
    }
  }

  // Movie pages listed in the sitemap but not attached to a saga's JSON-LD
  // (e.g. a series only "inspired by" a book) still get a row.
  const known = new Set(movies.map((m) => m.url))
  const movieUrls = locs.filter((u) => /\/movies\/[^/]+\/$/.test(u))

  for (const url of movieUrls) {
    const nodes = jsonLd(await get(url))
    const work = nodes.find((n) => n['@type'] === 'Movie' || n['@type'] === 'TVSeries')
    const faq = nodes.find((n) => n['@type'] === 'FAQPage')
    const answer = decode(faq?.mainEntity?.[0]?.acceptedAnswer?.text ?? '')
    const crumbs = nodes.find((n) => n['@type'] === 'BreadcrumbList')?.itemListElement ?? []
    const sagaUrl = crumbs.find((c) => /\/sagas\/[^/]+\/$/.test(c.item))?.item
    const year = work?.datePublished ?? null

    let row = movies.find((m) => m.url === url)
    if (!row && work) {
      row = {
        slug: url.split('/').filter(Boolean).pop(),
        title: decode(work.name),
        type: work['@type'] === 'TVSeries' ? 'series' : 'movie',
        url,
        saga: sagaUrl ? sagaUrl.split('/').filter(Boolean).pop() : null,
        book: work.isBasedOn ? decode(work.isBasedOn.name) : null,
        bookYear: work.isBasedOn?.datePublished ?? null,
        author: work.isBasedOn?.author ? decode(work.isBasedOn.author.name) : null,
      }
      movies.push(row)
    }
    if (row) { row.answer = answer; row.year = year }
    known.add(url)
  }

  const data = {
    source: ORIGIN,
    syncedAt: new Date().toISOString().slice(0, 10),
    sagas,
    movies,
  }
  await writeFile(OUT, JSON.stringify(data, null, 2) + '\n')
  console.log(`moviesbooks.json: ${sagas.length} sagas, ${movies.length} movies/series`)
}

main().catch((e) => { console.error(e); process.exit(1) })

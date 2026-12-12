// Pure logic for /what-book-is-this-movie-based-on. No DOM access, so it runs
// under vitest. Data shape is src/data/moviesbooks.json (scripts/sync-moviesbooks.mjs).

// Lowercase, strip accents and punctuation, collapse spaces. "Mockingjay – Part 1"
// and "mockingjay part 1" must meet in the middle.
export function normalize(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const STOP = new Set(['the', 'a', 'an', 'of', 'and'])

function tokens(s) {
  return normalize(s).split(' ').filter((t) => t && !STOP.has(t))
}

// Score one movie row against a query. Title hits beat book/saga/author hits,
// prefix beats substring. 0 means no match.
export function scoreMovie(movie, sagaName, query) {
  const q = normalize(query)
  if (!q) return 0
  const title = normalize(movie.title)
  let score = 0
  if (title === q) score = 100
  else if (title.startsWith(q)) score = 80
  else if (title.includes(q)) score = 60

  const qt = tokens(query)
  if (!qt.length) return score
  const fields = [
    { text: tokens(movie.title), w: 10 },
    { text: tokens(movie.book), w: 6 },
    { text: tokens(sagaName), w: 5 },
    { text: tokens(movie.author), w: 4 },
    { text: [String(movie.year || '')], w: 3 },
  ]
  let matchedAll = true
  let tokenScore = 0
  for (const t of qt) {
    let best = 0
    for (const f of fields) {
      if (f.text.some((w) => w === t)) best = Math.max(best, f.w)
      else if (f.text.some((w) => w.startsWith(t))) best = Math.max(best, f.w * 0.7)
    }
    if (!best) matchedAll = false
    tokenScore += best
  }
  if (matchedAll) score = Math.max(score, tokenScore * (10 / qt.length) * 0.5)
  return Math.round(score)
}

export function search(data, query, limit = 8) {
  const sagaName = Object.fromEntries(data.sagas.map((s) => [s.slug, s.name]))
  return data.movies
    .map((m) => ({ m, s: scoreMovie(m, sagaName[m.saga], query) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || (Number(b.m.year) || 0) - (Number(a.m.year) || 0) || a.m.title.localeCompare(b.m.title))
    .slice(0, limit)
    .map((r) => r.m)
}

// Everything the result card needs for one movie: the book, where it sits in
// the saga, the other adaptations of each book, and what to read next.
export function buildResult(data, slug) {
  const movie = data.movies.find((m) => m.slug === slug)
  if (!movie) return null
  const saga = data.sagas.find((s) => s.slug === movie.saga) || null
  const books = saga ? saga.books : []
  const idx = movie.book ? books.findIndex((b) => normalize(b.title) === normalize(movie.book)) : -1
  const adaptationsByBook = {}
  for (const m of data.movies) {
    if (m.saga !== movie.saga || !m.book) continue
    const key = normalize(m.book)
    ;(adaptationsByBook[key] = adaptationsByBook[key] || []).push(m)
  }
  const order = books.map((b, i) => ({
    ...b,
    current: i === idx,
    adaptations: (adaptationsByBook[normalize(b.title)] || []).map((m) => ({
      slug: m.slug,
      title: m.title,
      year: m.year,
      type: m.type,
    })),
  }))
  return {
    movie,
    saga,
    position: idx >= 0 ? idx + 1 : null,
    total: books.length,
    order,
    next: idx >= 0 && idx + 1 < books.length ? books[idx + 1] : null,
  }
}

// Only ever build links to the snapshot's own origin. The JSON is committed,
// but a bad sync should not be able to put a javascript: URL in an href.
export function safeSourceUrl(url, origin = 'https://moviesbooks.com') {
  try {
    const u = new URL(url)
    return u.origin === origin ? u.href : null
  } catch {
    return null
  }
}

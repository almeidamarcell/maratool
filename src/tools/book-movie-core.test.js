import { describe, test, expect } from 'vitest'
import data from '../data/moviesbooks.json'
import { normalize, search, buildResult, safeSourceUrl } from './book-movie-core.js'

describe('normalize', () => {
  test('folds dashes, ampersands, accents and case', () => {
    expect(normalize('Mockingjay – Part 1')).toBe('mockingjay part 1')
    expect(normalize('Songbirds & Snakes')).toBe('songbirds and snakes')
    expect(normalize('Pokémon')).toBe('pokemon')
  })
})

describe('search', () => {
  test('exact title ranks first', () => {
    expect(search(data, 'Silo')[0].slug).toBe('silo-apple-tv')
  })
  test('finds a movie by a word of its title', () => {
    expect(search(data, 'mockingjay').map((m) => m.slug)).toContain('mockingjay-part-1-2014')
  })
  test('finds adaptations by author name', () => {
    const slugs = search(data, 'tolkien', 20).map((m) => m.slug)
    expect(slugs).toContain('the-fellowship-of-the-ring-2001')
  })
  test('a year narrows the Dune adaptations', () => {
    expect(search(data, 'dune 1984')[0].slug).toBe('dune-1984')
  })
  test('nonsense returns nothing', () => {
    expect(search(data, 'zzzqqq')).toEqual([])
    expect(search(data, '   ')).toEqual([])
  })
})

describe('buildResult', () => {
  test('Dune: Part Three is book 2 of 6 and points at Children of Dune next', () => {
    const r = buildResult(data, 'dune-part-three-2026')
    expect(r.movie.book).toBe('Dune Messiah')
    expect(r.position).toBe(2)
    expect(r.total).toBe(6)
    expect(r.next.title).toBe('Children of Dune')
    expect(r.order[1].current).toBe(true)
  })
  test('each book lists every adaptation of it', () => {
    const r = buildResult(data, 'dune-2021')
    const first = r.order[0].adaptations.map((a) => a.slug)
    expect(first).toEqual(expect.arrayContaining(['dune-2021', 'dune-part-two-2024', 'dune-1984']))
  })
  test('a series only inspired by a book still resolves, without a position', () => {
    const r = buildResult(data, 'dune-prophecy')
    expect(r).not.toBeNull()
    expect(r.position).toBeNull()
    expect(r.movie.answer).toMatch(/Sisters of Dune/)
  })
  test('unknown slug is null', () => {
    expect(buildResult(data, 'nope')).toBeNull()
  })
})

describe('snapshot', () => {
  test('every movie belongs to a known saga and carries an answer', () => {
    const sagas = new Set(data.sagas.map((s) => s.slug))
    for (const m of data.movies) {
      expect(sagas.has(m.saga), m.slug).toBe(true)
      expect(m.answer, m.slug).toBeTruthy()
    }
  })
  test('every link stays on moviesbooks.com', () => {
    for (const m of data.movies) expect(safeSourceUrl(m.url), m.url).toBe(m.url)
    for (const s of data.sagas) expect(safeSourceUrl(s.url), s.url).toBe(s.url)
  })
})

describe('safeSourceUrl', () => {
  test('rejects other origins and schemes', () => {
    expect(safeSourceUrl('javascript:alert(1)')).toBeNull()
    expect(safeSourceUrl('https://evil.example/sagas/dune/')).toBeNull()
    expect(safeSourceUrl('not a url')).toBeNull()
  })
})

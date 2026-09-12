import { describe, it, expect } from 'vitest'
import { languageFor, tokenize, highlight, reindent } from './crx-highlight.js'

describe('languageFor', () => {
  it('maps extensions onto languages', () => {
    expect(languageFor('background.js')).toBe('js')
    expect(languageFor('manifest.json')).toBe('json')
    expect(languageFor('popup.css')).toBe('css')
    expect(languageFor('popup.html')).toBe('html')
    expect(languageFor('LICENSE')).toBe('text')
  })
  it('treats bundled TypeScript sources as js', () => {
    expect(languageFor('content.ts')).toBe('js')
  })
})

describe('highlight', () => {
  it('escapes HTML so archive contents cannot inject markup', () => {
    const out = highlight('var x = "<img src=x onerror=alert(1)>"', 'js')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
  })

  it('does not let a quote inside a regex literal open a string', () => {
    const out = highlight("var re = /['\"]/g; var after = 1", 'js')
    expect(out).toContain('after')
    expect(out).toContain('class="tok-regex"')
  })

  it('does not let a quote inside a comment open a string', () => {
    const out = highlight("// it's fine\nvar after = 1", 'js')
    expect(out).toContain('class="tok-comment"')
    expect(out).toContain('after')
  })

  it('does not treat // inside a string as a comment', () => {
    const out = highlight('var url = "https://example.com"', 'js')
    expect(out).not.toContain('tok-comment')
  })

  it('marks keywords', () => {
    expect(highlight('function f() { return 1 }', 'js')).toContain('class="tok-keyword"')
  })

  it('marks numbers', () => {
    expect(highlight('var n = 42', 'js')).toContain('class="tok-number"')
  })

  it('handles an unterminated string without losing the rest of the file', () => {
    const out = highlight('var a = "oops\nvar b = 2', 'js')
    expect(out).toContain('var')
  })

  it('treats a slash after an identifier as division, not a regex', () => {
    const out = highlight('var half = total / 2', 'js')
    expect(out).not.toContain('tok-regex')
  })

  it('marks JSON strings and numbers', () => {
    const out = highlight('{"manifest_version": 3}', 'json')
    expect(out).toContain('tok-string')
    expect(out).toContain('tok-number')
  })

  it('marks CSS comments without breaking on a URL', () => {
    const out = highlight('/* note */ a { background: url(http://x/y.png) }', 'css')
    expect(out).toContain('tok-comment')
    expect(out).toContain('y.png')
  })

  it('marks HTML tags and comments', () => {
    const out = highlight('<!-- hi --><div class="a">text</div>', 'html')
    expect(out).toContain('tok-comment')
    expect(out).toContain('tok-tag')
  })

  it('returns escaped plain text for an unknown language', () => {
    expect(highlight('a < b', 'text')).toBe('a &lt; b')
  })

  it('preserves the whole input when tokens are rejoined', () => {
    const src = 'function f(a) { /* c */ return a / 2 } // end\n'
    const rejoined = tokenize(src, 'js').map((t) => t.value).join('')
    expect(rejoined).toBe(src)
  })
})

describe('reindent', () => {
  it('breaks minified JS onto indented lines', () => {
    const out = reindent('function a(){return 1}', 'js')
    expect(out.split('\n').length).toBeGreaterThan(2)
    expect(out).toMatch(/\n {2}return 1/)
  })

  it('does not treat a brace inside a string as structure', () => {
    const out = reindent('var s = "a{b}c";', 'js')
    expect(out).toContain('"a{b}c"')
  })

  it('keeps the semicolons of a for-header on one line', () => {
    const out = reindent('for(var i=0;i<3;i++){x()}', 'js')
    expect(out).toMatch(/for\(var i=0;i<3;i\+\+\)/)
  })

  it('formats JSON through the parser when it is valid', () => {
    expect(reindent('{"a":1}', 'json')).toBe('{\n  "a": 1\n}')
  })

  it('leaves invalid JSON alone rather than mangling it', () => {
    expect(reindent('{"a":', 'json')).toBe('{"a":')
  })

  it('returns other languages untouched', () => {
    expect(reindent('<div></div>', 'html')).toBe('<div></div>')
  })

  it('nests indentation for nested blocks', () => {
    const out = reindent('function a(){if(b){c()}}', 'js')
    expect(out).toMatch(/\n {4}c\(\)/)
  })
})

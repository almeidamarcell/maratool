// Token-based highlighter for the file viewer. A regex pass over the whole
// source is the usual shortcut and it breaks on real extension code: a regex
// literal holding a quote, or a comment holding an apostrophe, opens a string
// that eats the rest of the file. Walking the text once in order costs about
// the same and cannot make that mistake.

import { escapeHtml } from './tool-utils.js'

var JS_KEYWORDS = ('await break case catch class const continue debugger default delete do else export extends ' +
  'finally for function if import in instanceof let new of return static super switch this throw try typeof ' +
  'var void while with yield async true false null undefined').split(' ')

var JS_KEYWORD_SET = {}
JS_KEYWORDS.forEach(function (k) { JS_KEYWORD_SET[k] = true })

// A slash starts a regex only where a value is expected. After an identifier
// or a closing bracket it is division.
var REGEX_OK_PUNCT = '([{,;:=!&|?+-*%~^<>\n'

export function languageFor(name) {
  var lower = String(name || '').toLowerCase()
  if (/\.(js|mjs|cjs|jsx|ts|tsx)$/.test(lower)) return 'js'
  if (/\.(json|webmanifest)$/.test(lower)) return 'json'
  if (/\.css$/.test(lower)) return 'css'
  if (/\.(html?|xhtml|svg|xml)$/.test(lower)) return 'html'
  return 'text'
}

function readQuoted(src, start) {
  var quote = src.charAt(start)
  var i = start + 1
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '\\') { i += 2; continue }
    if (c === quote) return i + 1
    // A single- or double-quoted string cannot span a line. Stopping at the
    // newline is what keeps one unterminated quote from eating the file.
    if (c === '\n' && quote !== '`') return i
    i++
  }
  return src.length
}

function readRegex(src, start) {
  var i = start + 1
  var inClass = false
  var closed = false
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '\\') { i += 2; continue }
    if (c === '\n') return -1
    if (inClass) {
      if (c === ']') inClass = false
    } else if (c === '[') {
      inClass = true
    } else if (c === '/') {
      i++
      closed = true
      break
    }
    i++
  }
  if (!closed) return -1
  while (i < src.length && /[a-z]/.test(src.charAt(i))) i++
  return i
}

function tokenizeJs(src) {
  var tokens = []
  var i = 0
  var lastMeaningful = null

  function push(type, value) {
    tokens.push({ type: type, value: value })
    if (!/^\s*$/.test(value)) lastMeaningful = tokens[tokens.length - 1]
  }

  function regexAllowed() {
    if (!lastMeaningful) return true
    if (lastMeaningful.type === 'keyword') return true
    if (lastMeaningful.type === 'text') {
      var last = lastMeaningful.value.charAt(lastMeaningful.value.length - 1)
      return REGEX_OK_PUNCT.indexOf(last) !== -1
    }
    return false
  }

  while (i < src.length) {
    var c = src.charAt(i)

    if (c === '/' && src.charAt(i + 1) === '/') {
      var lineEnd = src.indexOf('\n', i)
      if (lineEnd < 0) lineEnd = src.length
      push('comment', src.slice(i, lineEnd))
      i = lineEnd
      continue
    }
    if (c === '/' && src.charAt(i + 1) === '*') {
      var blockEnd = src.indexOf('*/', i + 2)
      blockEnd = blockEnd < 0 ? src.length : blockEnd + 2
      push('comment', src.slice(i, blockEnd))
      i = blockEnd
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      var strEnd = readQuoted(src, i)
      push('string', src.slice(i, strEnd))
      i = strEnd
      continue
    }
    if (c === '/' && regexAllowed()) {
      var reEnd = readRegex(src, i)
      if (reEnd > 0) {
        push('regex', src.slice(i, reEnd))
        i = reEnd
        continue
      }
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src.charAt(i + 1)))) {
      var numEnd = i
      while (numEnd < src.length && /[0-9a-fx.eE_+-]/.test(src.charAt(numEnd))) {
        var ch = src.charAt(numEnd)
        // A sign only continues a number as part of an exponent.
        if ((ch === '+' || ch === '-') && !/[eE]/.test(src.charAt(numEnd - 1))) break
        numEnd++
      }
      push('number', src.slice(i, numEnd))
      i = numEnd
      continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      var wordEnd = i
      while (wordEnd < src.length && /[A-Za-z0-9_$]/.test(src.charAt(wordEnd))) wordEnd++
      var word = src.slice(i, wordEnd)
      push(JS_KEYWORD_SET[word] ? 'keyword' : 'text', word)
      i = wordEnd
      continue
    }
    push('text', c)
    i++
  }
  return tokens
}

function tokenizeJson(src) {
  var tokens = []
  var i = 0
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '"') {
      var end = readQuoted(src, i)
      tokens.push({ type: 'string', value: src.slice(i, end) })
      i = end
      continue
    }
    if (/[-0-9]/.test(c)) {
      var numEnd = i + 1
      while (numEnd < src.length && /[0-9.eE+-]/.test(src.charAt(numEnd))) numEnd++
      tokens.push({ type: 'number', value: src.slice(i, numEnd) })
      i = numEnd
      continue
    }
    if (/[a-z]/.test(c)) {
      var wordEnd = i
      while (wordEnd < src.length && /[a-z]/.test(src.charAt(wordEnd))) wordEnd++
      var word = src.slice(i, wordEnd)
      tokens.push({ type: /^(true|false|null)$/.test(word) ? 'keyword' : 'text', value: word })
      i = wordEnd
      continue
    }
    tokens.push({ type: 'text', value: c })
    i++
  }
  return tokens
}

function tokenizeCss(src) {
  var tokens = []
  var i = 0
  while (i < src.length) {
    var c = src.charAt(i)
    if (c === '/' && src.charAt(i + 1) === '*') {
      var end = src.indexOf('*/', i + 2)
      end = end < 0 ? src.length : end + 2
      tokens.push({ type: 'comment', value: src.slice(i, end) })
      i = end
      continue
    }
    if (c === '"' || c === "'") {
      var strEnd = readQuoted(src, i)
      tokens.push({ type: 'string', value: src.slice(i, strEnd) })
      i = strEnd
      continue
    }
    if (c === '@') {
      var atEnd = i + 1
      while (atEnd < src.length && /[a-zA-Z-]/.test(src.charAt(atEnd))) atEnd++
      tokens.push({ type: 'keyword', value: src.slice(i, atEnd) })
      i = atEnd
      continue
    }
    if (/[0-9]/.test(c)) {
      var numEnd = i
      while (numEnd < src.length && /[0-9.]/.test(src.charAt(numEnd))) numEnd++
      while (numEnd < src.length && /[a-z%]/.test(src.charAt(numEnd))) numEnd++
      tokens.push({ type: 'number', value: src.slice(i, numEnd) })
      i = numEnd
      continue
    }
    tokens.push({ type: 'text', value: c })
    i++
  }
  return tokens
}

function tokenizeHtml(src) {
  var tokens = []
  var i = 0
  while (i < src.length) {
    if (src.slice(i, i + 4) === '<!--') {
      var end = src.indexOf('-->', i)
      end = end < 0 ? src.length : end + 3
      tokens.push({ type: 'comment', value: src.slice(i, end) })
      i = end
      continue
    }
    if (src.charAt(i) === '<') {
      var tagEnd = i
      var quote = ''
      while (tagEnd < src.length) {
        var ch = src.charAt(tagEnd)
        if (quote) {
          if (ch === quote) quote = ''
        } else if (ch === '"' || ch === "'") {
          quote = ch
        } else if (ch === '>') {
          tagEnd++
          break
        }
        tagEnd++
      }
      var tag = src.slice(i, tagEnd)
      // Split the tag so attribute values read differently from the tag name.
      tag.split(/("[^"]*"|'[^']*')/).forEach(function (part) {
        if (!part) return
        tokens.push({ type: /^["']/.test(part) ? 'string' : 'tag', value: part })
      })
      i = tagEnd
      continue
    }
    var next = src.indexOf('<', i)
    if (next < 0) next = src.length
    tokens.push({ type: 'text', value: src.slice(i, next) })
    i = next
  }
  return tokens
}

export function tokenize(text, language) {
  var src = String(text == null ? '' : text)
  if (language === 'js') return tokenizeJs(src)
  if (language === 'json') return tokenizeJson(src)
  if (language === 'css') return tokenizeCss(src)
  if (language === 'html') return tokenizeHtml(src)
  return [{ type: 'text', value: src }]
}

export function highlight(text, language) {
  return tokenize(text, language)
    .map(function (t) {
      var escaped = escapeHtml(t.value)
      if (t.type === 'text') return escaped
      return '<span class="tok-' + t.type + '">' + escaped + '</span>'
    })
    .join('')
}

// Indentation only. It does not reflow expressions, reorder anything, or claim
// to be a formatter — the button says "Re-indent" for that reason.
export function reindent(text, language) {
  if (language === 'json') {
    try {
      return JSON.stringify(JSON.parse(text), null, 2)
    } catch (e) {
      return text
    }
  }
  if (language !== 'js' && language !== 'css') return text

  var tokens = tokenize(text, language)
  var out = ''
  var depth = 0
  var parens = 0
  var fresh = true

  function pad() { return new Array(Math.max(0, depth) + 1).join('  ') }
  function write(value) {
    if (fresh) { out += pad(); fresh = false }
    out += value
  }
  function newline() {
    out = out.replace(/[ \t]+$/, '')
    if (out && !/\n$/.test(out)) out += '\n'
    fresh = true
  }

  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i]
    var v = t.value

    if (t.type === 'text' && /^\s+$/.test(v)) {
      if (!fresh && !/\s$/.test(out)) out += ' '
      continue
    }
    if (t.type === 'comment') {
      write(v)
      if (v.slice(0, 2) === '//') newline()
      continue
    }
    if (t.type === 'text' && v === '(') { parens++; write(v); continue }
    if (t.type === 'text' && v === ')') { parens = Math.max(0, parens - 1); write(v); continue }

    // Inside parentheses a brace or semicolon is an argument or a for-header,
    // not a block. Breaking there turns `for(;;)` into three broken lines.
    if (parens === 0 && t.type === 'text' && v === '{') {
      if (!fresh) out = out.replace(/\s+$/, '') + ' '
      write('{')
      depth++
      newline()
      continue
    }
    if (parens === 0 && t.type === 'text' && v === '}') {
      depth--
      if (!fresh) newline()
      write('}')
      newline()
      continue
    }
    if (parens === 0 && t.type === 'text' && v === ';') {
      write(';')
      newline()
      continue
    }
    write(v)
  }

  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

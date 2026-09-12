// UI for the CRX viewer. Parsing lives in crx-core.js, the manifest report in
// crx-manifest.js, and highlighting in crx-highlight.js — this file is the
// only one that touches the DOM.

import {
  openArchive, readEntry, verifyArchive, hasInflate, parseExtensionSource,
} from './crx-core.js'
import { analyzeManifest } from './crx-manifest.js'
import { languageFor, highlight, reindent } from './crx-highlight.js'
import {
  setVisible, formatSize, escapeHtml, makeProgress, nextPaint,
  downloadBlob, attachCopyButton,
} from './tool-utils.js'

var el = function (id) { return document.getElementById(id) }

var dom = {}
var state = {
  archive: null,
  verification: null,
  manifest: null,
  current: null,
  inflated: null,
  searchToken: 0,
  searchSkipped: [],
  sourceName: '',
}

var TEXT_EXT = /\.(js|mjs|cjs|jsx|ts|tsx|json|webmanifest|css|html?|xhtml|xml|svg|txt|md|markdown|csv|yml|yaml|properties|map)$/i
var IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i
var SEARCH_SIZE_LIMIT = 4 * 1024 * 1024

function showError(message) {
  dom.error.textContent = message
  setVisible(dom.error, !!message)
}

function clearError() { showError('') }

// ─────────────────────────────────────────────────────────────── loading

function findEntry(name) {
  var entries = state.archive.entries
  for (var i = 0; i < entries.length; i++) if (entries[i].name === name) return entries[i]
  return null
}

// Reads the message bundle a localised manifest points at, so the header card
// shows the extension's actual name instead of `__MSG_extName__`.
async function loadMessages(archive, defaultLocale) {
  var candidates = []
  if (defaultLocale) candidates.push('_locales/' + defaultLocale + '/messages.json')
  candidates.push('_locales/en/messages.json', '_locales/en_US/messages.json')

  for (var i = 0; i < candidates.length; i++) {
    var entry = findEntry(candidates[i])
    if (!entry) continue
    var read = await readEntry(archive, entry)
    if (!read.bytes) continue
    try {
      return JSON.parse(new TextDecoder('utf-8').decode(read.bytes))
    } catch (e) {
      return null
    }
  }
  return null
}

async function loadManifest(archive) {
  var entry = findEntry('manifest.json')
  if (!entry) {
    return { error: 'This archive has no manifest.json, so it is not a browser extension. The file list below still works.' }
  }
  var read = await readEntry(archive, entry)
  if (!read.bytes) return { error: read.error }

  var text = new TextDecoder('utf-8').decode(read.bytes)
  var first = analyzeManifest(text)
  if (first.error) return first
  // Only pay for the locale file when the manifest actually needs it.
  if (!/^__MSG_/.test(first.name) && !/^__MSG_/.test(first.description)) return first
  return analyzeManifest(text, await loadMessages(archive, first.defaultLocale))
}

export async function loadBytes(bytes, expectedId) {
  clearError()
  setVisible(dom.result, false)
  setVisible(dom.progress, true)
  var progress = makeProgress(dom.progressText, dom.progressFill)
  progress.pending('Reading the archive…')
  await nextPaint()

  try {
    var archive = openArchive(bytes)
    state.archive = archive
    state.inflated = new Map()
    state.current = null
    state.searchSkipped = []

    progress.pending('Checking the signature…')
    state.verification = await verifyArchive(archive, expectedId || null)

    progress.pending('Reading manifest.json…')
    state.manifest = await loadManifest(archive)

    renderSummary()
    renderManifest()
    renderTree()
    resetViewer()
    setVisible(dom.searchResults, false)

    setVisible(dom.progress, false)
    setVisible(dom.result, true)

    if (!hasInflate()) {
      showError('This browser cannot decompress archives, so most files will not open. Chrome 103, Safari 16.4 or Firefox 113 and newer can.')
    }
  } catch (e) {
    setVisible(dom.progress, false)
    showError(e && e.message ? e.message : 'This file could not be read.')
  }
}

// ─────────────────────────────────────────────────────────────── summary

function card(label, value, className) {
  return '<dl class="crx-card"><dt>' + escapeHtml(label) + '</dt><dd' +
    (className ? ' class="' + className + '"' : '') + '>' + value + '</dd></dl>'
}

// Signature, derived identity and requested identity are three separate
// findings. A repack passes the first two and fails the third, and collapsing
// them into one badge is exactly how that case gets missed.
function signatureCards(v) {
  var labels = {
    valid: ['Signature verified', 'crx-sig-valid'],
    invalid: ['Signature does not match', 'crx-sig-invalid'],
    unsigned: ['Not signed', 'crx-sig-unknown'],
    unsupported: ['Cannot be checked here', 'crx-sig-unknown'],
  }
  var pick = labels[v.signature] || labels.unsupported
  var html = card('Signature', escapeHtml(pick[0]), pick[1])

  if (v.derivedId) {
    html += card('Extension ID', escapeHtml(v.derivedId))
    if (v.declaredId && !v.idMatchesKey) {
      html += card('Identity', 'The header claims ' + escapeHtml(v.declaredId) +
        ', which is not the ID of the signing key.', 'crx-sig-invalid')
    }
    if (v.matchesExpected === false) {
      html += card('Repack warning', 'This is not the extension ID you asked for. It has been signed by a different key.', 'crx-sig-invalid')
    }
  }
  return html
}

export function renderSummary() {
  var archive = state.archive
  var v = state.verification
  var m = state.manifest || {}
  var files = archive.entries.filter(function (e) { return !e.isDirectory })
  var unpacked = files.reduce(function (n, e) { return n + e.size }, 0)
  var packed = files.reduce(function (n, e) { return n + e.compressedSize }, 0)
  var formatLabel = { crx2: 'CRX 2', crx3: 'CRX 3', zip: 'ZIP (no CRX header)' }

  var html = ''
  if (m.name) html += card('Extension', escapeHtml(m.name) + (m.version ? ' ' + escapeHtml(m.version) : ''))
  if (m.manifestVersion) html += card('Manifest version', 'MV' + m.manifestVersion)
  html += card('Container', escapeHtml(formatLabel[archive.crx.format] || 'Unknown'))
  html += signatureCards(v)
  html += card('Files', String(files.length))
  html += card('Unpacked size', escapeHtml(formatSize(unpacked)))
  if (packed && unpacked) {
    html += card('Packed size', escapeHtml(formatSize(packed)) + ' (' + Math.round((packed / unpacked) * 100) + '%)')
  }
  dom.summary.innerHTML = html
}

// ────────────────────────────────────────────────────────────── manifest

function permissionList(items) {
  if (!items.length) return ''
  return '<ul class="crx-perm-list">' + items.map(function (p) {
    return '<li' + (p.known ? '' : ' class="crx-perm-unknown"') + '><code>' +
      escapeHtml(p.id) + '</code><span>' + escapeHtml(p.explanation) + '</span></li>'
  }).join('') + '</ul>'
}

function hostList(label, hosts) {
  if (!hosts.length) return ''
  return '<h4>' + escapeHtml(label) + '</h4><ul class="crx-perm-list">' + hosts.map(function (h) {
    return '<li><code>' + escapeHtml(h) + '</code><span></span></li>'
  }).join('') + '</ul>'
}

export function renderManifest() {
  var m = state.manifest
  if (!m || m.error) {
    dom.manifest.innerHTML = '<h3>Manifest</h3><p class="crx-quiet-note">' +
      escapeHtml((m && m.error) || 'No manifest could be read.') + '</p>'
    return
  }

  var html = '<h3>What this extension can do</h3>'

  if (m.observations.length) {
    html += '<ul class="crx-observations">' + m.observations.map(function (o) {
      return '<li><strong>' + escapeHtml(o.title) + '</strong><span>' + escapeHtml(o.detail) +
        '</span> <em>' + escapeHtml(o.source) + '</em></li>'
    }).join('') + '</ul>'
  } else {
    html += '<p class="crx-quiet-note">Nothing here reaches beyond the extension itself. It declares no broad site access and no permission that reads your browsing, your clipboard or your other extensions.</p>'
  }

  if (m.permissions.length) html += '<h4>Permissions requested</h4>' + permissionList(m.permissions)
  if (m.optionalPermissions.length) {
    html += '<h4>Optional permissions, asked for later</h4>' + permissionList(m.optionalPermissions)
  }
  html += hostList('Site access: the whole web', m.hostPermissions.broad)
  html += hostList('Site access: specific sites', m.hostPermissions.specific)

  if (m.contentScripts.length) {
    html += '<h4>Scripts injected into pages</h4><ul class="crx-perm-list">' + m.contentScripts.map(function (cs) {
      var files = cs.js.concat(cs.css).join(', ')
      return '<li><code>' + escapeHtml(files || '(inline)') + '</code><span>runs on ' +
        escapeHtml(cs.matches.join(', ') || 'nothing declared') + ' at ' + escapeHtml(cs.runAt) +
        (cs.allFrames ? ', in every frame' : '') + '</span></li>'
    }).join('') + '</ul>'
  }

  var bgLabel = {
    service_worker: 'A service worker, started on demand',
    persistent: 'A persistent background page, always running',
    event: 'An event page, started on demand',
    none: 'No background code',
  }
  html += '<h4>Background</h4><ul class="crx-perm-list"><li><code>' +
    escapeHtml(m.background.scripts.join(', ') || '—') + '</code><span>' +
    escapeHtml(bgLabel[m.background.type]) + '</span></li></ul>'

  if (m.csp.value) {
    html += '<h4>Content security policy</h4><ul class="crx-perm-list"><li><code>' +
      escapeHtml(m.csp.value) + '</code><span></span></li></ul>'
  }

  dom.manifest.innerHTML = html
}

// ────────────────────────────────────────────────────────────────── tree

// Central-directory order is arbitrary, so the flat name list becomes a tree
// here: directories first, then files, each sorted by name.
export function buildTree(entries) {
  var root = { name: '', dirs: {}, files: [] }
  entries.forEach(function (entry) {
    if (entry.isDirectory) return
    var parts = entry.name.split('/')
    var node = root
    for (var i = 0; i < parts.length - 1; i++) {
      var part = parts[i]
      if (!node.dirs[part]) node.dirs[part] = { name: part, dirs: {}, files: [] }
      node = node.dirs[part]
    }
    node.files.push(entry)
  })
  return root
}

function nodeHtml(node) {
  var html = ''
  Object.keys(node.dirs).sort().forEach(function (key) {
    var dir = node.dirs[key]
    html += '<div class="crx-node crx-dir"><span class="crx-node-name">' +
      escapeHtml(dir.name) + '/</span></div>'
    html += '<div class="crx-children">' + nodeHtml(dir) + '</div>'
  })
  node.files.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1 }).forEach(function (entry) {
    var flag = ''
    if (entry.encrypted) flag = 'locked'
    else if (!entry.supported) flag = 'method ' + entry.method
    html += '<button type="button" class="crx-node" data-name="' + escapeHtml(entry.name) + '">' +
      '<span class="crx-node-name">' + escapeHtml(entry.name.split('/').pop()) + '</span>' +
      (flag ? '<span class="crx-node-flag">' + escapeHtml(flag) + '</span>' : '') +
      '<span class="crx-node-size">' + escapeHtml(formatSize(entry.size)) + '</span></button>'
  })
  return html
}

export function renderTree() {
  dom.tree.innerHTML = nodeHtml(buildTree(state.archive.entries))
}

function markCurrent(name) {
  var nodes = dom.tree.querySelectorAll('.crx-node[data-name]')
  for (var i = 0; i < nodes.length; i++) {
    nodes[i].setAttribute('aria-current', nodes[i].getAttribute('data-name') === name ? 'true' : 'false')
  }
}

function resetViewer() {
  dom.viewPath.textContent = 'Select a file'
  dom.viewMeta.textContent = ''
  dom.viewBody.innerHTML = '<p class="crx-empty">Pick a file from the list to read it.</p>'
  setVisible(dom.reindent, false)
  setVisible(dom.downloadFile, false)
  setVisible(dom.copy, false)
}

// ──────────────────────────────────────────────────────────────── viewer

// Returns null when the bytes are not text. `fatal: true` throws on an invalid
// sequence, which is the only reliable way to tell a UTF-8 file from a binary
// one — the lenient decoder happily returns a page of replacement characters.
export function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (e) {
    return null
  }
}

export function renderCode(text, language, hitLine) {
  var lines = text.split('\n')
  var gutter = ''
  var body = ''
  for (var i = 0; i < lines.length; i++) {
    var n = i + 1
    gutter += n + '\n'
    var rendered = highlight(lines[i], language)
    body += n === hitLine
      ? '<span class="crx-code-line-hit" id="crx-line-' + n + '">' + rendered + '</span>\n'
      : rendered + '\n'
  }
  return '<div class="crx-code"><div class="crx-code-gutter">' + gutter +
    '</div><div class="crx-code-text">' + body + '</div></div>'
}

export function renderHex(bytes) {
  var limit = Math.min(bytes.length, 4096)
  var out = ''
  for (var offset = 0; offset < limit; offset += 16) {
    var hex = ''
    var ascii = ''
    for (var i = 0; i < 16; i++) {
      if (offset + i < limit) {
        var b = bytes[offset + i]
        hex += (b < 16 ? '0' : '') + b.toString(16) + ' '
        ascii += b >= 32 && b < 127 ? String.fromCharCode(b) : '.'
      } else {
        hex += '   '
      }
    }
    out += ('0000000' + offset.toString(16)).slice(-8) + '  ' + hex + ' ' + ascii + '\n'
  }
  if (bytes.length > limit) out += '\n… ' + formatSize(bytes.length - limit) + ' more not shown.\n'
  return '<pre class="crx-hex">' + escapeHtml(out) + '</pre>'
}

// An object URL assigned to an <img> outlives the element unless it is
// revoked, so every new preview releases the previous one. Without this, each
// icon clicked leaks for the lifetime of the page.
var previewUrl = null
function releasePreview() {
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null }
}

function renderImage(bytes, name) {
  releasePreview()
  previewUrl = URL.createObjectURL(new Blob([bytes]))
  return '<div class="crx-image-wrap"><img src="' + previewUrl + '" alt="' + escapeHtml(name) + '" /></div>'
}

export async function openFile(name, hitLine) {
  var entry = findEntry(name)
  if (!entry) return

  markCurrent(name)
  dom.viewPath.textContent = name
  dom.viewBody.innerHTML = '<p class="crx-empty">Reading…</p>'
  setVisible(dom.reindent, false)
  setVisible(dom.copy, false)
  setVisible(dom.downloadFile, false)

  var read = state.inflated.get(name)
  if (!read) {
    read = await readEntry(state.archive, entry)
    state.inflated.set(name, read)
  }

  var meta = [formatSize(entry.size)]
  if (entry.modified) meta.push(entry.modified.toISOString().slice(0, 10))
  if (read.bytes && !read.crcOk) meta.push('CRC mismatch, this entry may be corrupt')
  dom.viewMeta.textContent = meta.join(' · ')

  if (!read.bytes) {
    dom.viewBody.innerHTML = '<p class="crx-empty">' + escapeHtml(read.error) + '</p>'
    return
  }

  setVisible(dom.downloadFile, true)

  if (IMAGE_EXT.test(name)) {
    state.current = null
    dom.viewBody.innerHTML = renderImage(read.bytes, name)
    return
  }

  var text = decodeText(read.bytes)
  if (text === null) {
    state.current = null
    dom.viewBody.innerHTML = renderHex(read.bytes)
    return
  }

  var language = languageFor(name)
  state.current = { name: name, text: text, language: language, bytes: read.bytes, reindented: false }
  dom.viewBody.innerHTML = renderCode(text, language, hitLine || 0)
  setVisible(dom.copy, true)
  setVisible(dom.reindent, language === 'js' || language === 'css' || language === 'json')
  dom.reindent.textContent = 'Re-indent'

  if (hitLine) {
    var target = document.getElementById('crx-line-' + hitLine)
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center' })
  }
}

// ──────────────────────────────────────────────────────────────── search

// A slash-delimited query is treated as a regex, anything else as a literal.
// Escaping the literal matters: searching for "manifest.json" should not have
// the dot match any character.
export function compileQuery(query) {
  var trimmed = String(query || '').trim()
  if (!trimmed) return null
  var asRegex = trimmed.match(/^\/(.+)\/([gimsu]*)$/)
  try {
    if (asRegex) return new RegExp(asRegex[1], asRegex[2].replace('g', '') + 'g')
    return new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  } catch (e) {
    return null
  }
}

export async function searchArchive(query) {
  var pattern = compileQuery(query)
  if (!pattern) return []

  var token = ++state.searchToken
  var entries = state.archive.entries.filter(function (e) {
    return !e.isDirectory && e.supported && TEXT_EXT.test(e.name)
  })
  var results = []
  var skipped = []
  var progress = makeProgress(dom.progressText, dom.progressFill)
  setVisible(dom.progress, true)
  setVisible(dom.searchCancel, true)

  for (var i = 0; i < entries.length; i++) {
    if (token !== state.searchToken) break
    var entry = entries[i]
    progress.set('Searching ' + (i + 1) + ' of ' + entries.length + '…', (i + 1) / entries.length)

    if (entry.size > SEARCH_SIZE_LIMIT) { skipped.push(entry.name); continue }

    var read = state.inflated.get(entry.name)
    if (!read) {
      read = await readEntry(state.archive, entry)
      state.inflated.set(entry.name, read)
    }
    if (!read.bytes) continue
    var text = decodeText(read.bytes)
    if (text === null) continue

    var hits = []
    var lines = text.split('\n')
    for (var l = 0; l < lines.length && hits.length < 50; l++) {
      pattern.lastIndex = 0
      if (pattern.test(lines[l])) {
        hits.push({ line: l + 1, text: lines[l].length > 200 ? lines[l].slice(0, 200) + '…' : lines[l] })
      }
    }
    if (hits.length) results.push({ name: entry.name, hits: hits })

    // Yield so the progress bar paints and Cancel stays clickable.
    if (i % 5 === 0) await nextPaint()
  }

  setVisible(dom.progress, false)
  setVisible(dom.searchCancel, false)
  if (token !== state.searchToken) return null
  state.searchSkipped = skipped
  return results
}

export function renderSearchResults(results, query) {
  if (!results) return
  var total = results.reduce(function (n, r) { return n + r.hits.length }, 0)
  if (!total) {
    dom.searchResults.innerHTML = '<p class="crx-quiet-note">No file contains ' + escapeHtml(query) + '.</p>'
    setVisible(dom.searchResults, true)
    return
  }

  var html = '<p class="crx-quiet-note">' + total + ' match' + (total === 1 ? '' : 'es') +
    ' in ' + results.length + ' file' + (results.length === 1 ? '' : 's') + '.</p>'

  results.forEach(function (r) {
    html += '<p class="crx-hit-file">' + escapeHtml(r.name) + '</p>'
    r.hits.forEach(function (h) {
      html += '<button type="button" class="crx-hit" data-name="' + escapeHtml(r.name) +
        '" data-line="' + h.line + '">' + h.line + ': ' + escapeHtml(h.text.trim()) + '</button>'
    })
  })

  // Naming what was skipped beats dropping it silently: a 6 MB bundle is
  // exactly the file someone is looking through.
  if (state.searchSkipped.length) {
    html += '<p class="crx-quiet-note">Skipped as too large to scan: ' +
      escapeHtml(state.searchSkipped.join(', ')) + '. Open them directly to read them.</p>'
  }

  dom.searchResults.innerHTML = html
  setVisible(dom.searchResults, true)
}

// ───────────────────────────────────────────────────────────── downloads

// The ZIP inside a CRX is already a complete, valid archive: the container is
// a prefix, not a wrapper. So "convert to zip" is a slice, which is why this
// neither recompresses nor needs a ZIP writer. Central-directory offsets are
// relative to the start of the ZIP, and slicing preserves that.
export function zipBytes(archive) {
  return archive.bytes.subarray(archive.zipOffset)
}

export function zipFilename(sourceName, manifest) {
  var base = ''
  if (manifest && manifest.name) base = manifest.name
  else if (sourceName) base = String(sourceName).replace(/\.(crx|zip|xpi)$/i, '')
  base = (base || 'extension').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase()
  var version = manifest && manifest.version ? '-' + manifest.version : ''
  return (base || 'extension') + version + '.zip'
}

// ─────────────────────────────────────────────────────────── store loading

var API_BASE = 'https://maratool-crx-api.maravilhosa.workers.dev'

var PROXY_ERRORS = {
  400: 'That does not look like an extension ID or a store URL.',
  403: 'This tool only fetches from the extension stores. Download the file and drop it in instead.',
  404: 'The store has no extension with that ID.',
  413: 'That extension is too large to fetch through the proxy. Download it and drop it in.',
  429: 'Too many requests in the last minute. Wait a moment, or drop the file in directly.',
}

// addons.mozilla.org serves its API with CORS open, so the browser resolves a
// Firefox slug to a download URL itself and the proxy only carries the bytes.
async function resolveFirefox(slug) {
  var res = await fetch('https://addons.mozilla.org/api/v5/addons/addon/' + encodeURIComponent(slug) + '/')
  if (!res.ok) throw new Error('No Firefox add-on with that name was found.')
  var data = await res.json()
  var file = data && data.current_version && data.current_version.file
  if (!file || !file.url) throw new Error('That add-on has no downloadable file.')
  return file.url
}

export async function loadFromInput(input) {
  var source = parseExtensionSource(input)
  if (!source) {
    showError('Paste a Chrome Web Store URL, a 32-character extension ID, or a direct https link to a .crx or .xpi file.')
    return
  }

  clearError()
  setVisible(dom.result, false)
  setVisible(dom.progress, true)
  var progress = makeProgress(dom.progressText, dom.progressFill)
  progress.pending('Fetching the extension…')
  await nextPaint()

  try {
    var endpoint
    if (source.kind === 'firefox') {
      progress.pending('Looking up the add-on…')
      endpoint = API_BASE + '/api/crx?url=' + encodeURIComponent(await resolveFirefox(source.slug))
      state.sourceName = source.slug
    } else if (source.kind === 'url') {
      endpoint = API_BASE + '/api/crx?url=' + encodeURIComponent(source.url)
      state.sourceName = source.url.split('/').pop()
    } else {
      endpoint = API_BASE + '/api/crx?id=' + source.id + '&store=' + source.kind
      state.sourceName = source.id
    }

    var res
    try {
      res = await fetch(endpoint)
    } catch (e) {
      throw new Error('The download proxy could not be reached. Store loading is unavailable right now, but downloading the file and dropping it in still works.')
    }

    if (!res.ok) {
      var body = null
      try { body = await res.json() } catch (e) { /* not JSON */ }
      throw new Error((body && body.error) || PROXY_ERRORS[res.status] ||
        'The download failed with status ' + res.status + '.')
    }

    var bytes = new Uint8Array(await res.arrayBuffer())
    setVisible(dom.progress, false)
    await loadBytes(bytes, source.id)
  } catch (e) {
    setVisible(dom.progress, false)
    showError(e.message)
  }
}

// ────────────────────────────────────────────────────────────────── boot

function readFileBytes(file) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader()
    reader.onload = function () { resolve(new Uint8Array(reader.result)) }
    reader.onerror = function () { reject(new Error('Could not read ' + file.name + '.')) }
    reader.readAsArrayBuffer(file)
  })
}

async function handleFile(file) {
  if (!file) return
  state.sourceName = file.name
  try {
    await loadBytes(await readFileBytes(file), null)
  } catch (e) {
    showError(e.message)
  }
}

function init() {
  dom = {
    drop: el('crx-drop'), file: el('crx-file'), url: el('crx-url'), urlGo: el('crx-url-go'),
    error: el('crx-error'), progress: el('crx-progress'), progressText: el('crx-progress-text'),
    progressFill: el('crx-progress-fill'), result: el('crx-result'), summary: el('crx-summary'),
    manifest: el('crx-manifest'), tree: el('crx-tree'), viewPath: el('crx-view-path'),
    viewMeta: el('crx-view-meta'), viewBody: el('crx-view-body'), copy: el('crx-copy'),
    reindent: el('crx-reindent'), downloadFile: el('crx-download-file'),
    downloadZip: el('crx-download-zip'), search: el('crx-search'), searchGo: el('crx-search-go'),
    searchCancel: el('crx-search-cancel'), searchResults: el('crx-search-results'),
  }
  if (!dom.drop) return

  dom.drop.addEventListener('click', function () { dom.file.click() })
  dom.drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dom.file.click() }
  })
  dom.file.addEventListener('change', function () { handleFile(dom.file.files[0]) })
  dom.drop.addEventListener('dragover', function (e) {
    e.preventDefault()
    dom.drop.classList.add('dragging')
  })
  dom.drop.addEventListener('dragleave', function () { dom.drop.classList.remove('dragging') })
  dom.drop.addEventListener('drop', function (e) {
    e.preventDefault()
    dom.drop.classList.remove('dragging')
    handleFile(e.dataTransfer.files[0])
  })

  dom.urlGo.addEventListener('click', function () { loadFromInput(dom.url.value) })
  dom.url.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); loadFromInput(dom.url.value) }
  })

  dom.tree.addEventListener('click', function (e) {
    var button = e.target.closest('.crx-node[data-name]')
    if (button) openFile(button.getAttribute('data-name'), 0)
  })

  attachCopyButton(dom.copy, function () {
    return state.current ? state.current.text : ''
  })

  dom.reindent.addEventListener('click', function () {
    var cur = state.current
    if (!cur) return
    if (cur.reindented) {
      cur.text = new TextDecoder('utf-8').decode(cur.bytes)
      cur.reindented = false
      dom.reindent.textContent = 'Re-indent'
    } else {
      cur.text = reindent(cur.text, cur.language)
      cur.reindented = true
      dom.reindent.textContent = 'Original'
    }
    dom.viewBody.innerHTML = renderCode(cur.text, cur.language, 0)
  })

  dom.downloadFile.addEventListener('click', function () {
    var name = dom.viewPath.textContent
    var read = state.inflated && state.inflated.get(name)
    if (!read || !read.bytes) return
    downloadBlob(new Blob([read.bytes]), name.split('/').pop())
  })

  dom.downloadZip.addEventListener('click', function () {
    if (!state.archive) return
    downloadBlob(
      new Blob([zipBytes(state.archive)], { type: 'application/zip' }),
      zipFilename(state.sourceName, state.manifest),
    )
  })

  async function runSearch() {
    if (!state.archive) return
    var query = dom.search.value
    if (!query.trim()) { setVisible(dom.searchResults, false); return }
    if (!compileQuery(query)) { showError('That search is not a valid pattern.'); return }
    clearError()
    renderSearchResults(await searchArchive(query), query)
  }

  dom.searchGo.addEventListener('click', runSearch)
  dom.search.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); runSearch() }
  })
  // Bumping the token is what stops the loop: it checks the token each turn.
  dom.searchCancel.addEventListener('click', function () { state.searchToken++ })
  dom.searchResults.addEventListener('click', function (e) {
    var hit = e.target.closest('.crx-hit')
    if (hit) openFile(hit.getAttribute('data-name'), Number(hit.getAttribute('data-line')))
  })
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init)
else init()

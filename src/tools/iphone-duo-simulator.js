import './hash-state.js'
import { attachCopyButton, setVisible } from './tool-utils.js'
import {
  DUO, viewport, physical, aspectLabel, ppi,
  ladderReport, foldReport, foldDelta, creaseAxis, foldCss,
} from './iphone-duo-core.js'

;(function () {
  var stage = document.getElementById('duo-stage')
  if (!stage) return

  var tabUrl = document.getElementById('duo-tab-url')
  var tabHtml = document.getElementById('duo-tab-html')
  var panelUrl = document.getElementById('duo-panel-url')
  var panelHtml = document.getElementById('duo-panel-html')
  var urlInput = document.getElementById('duo-url')
  var loadBtn = document.getElementById('duo-load')
  var htmlInput = document.getElementById('duo-html')
  var zoomSel = document.getElementById('duo-zoom')
  var rotateBtn = document.getElementById('duo-rotate')
  var creaseBtn = document.getElementById('duo-crease-btn')
  var creaseEl = document.getElementById('duo-crease')
  var errorEl = document.getElementById('duo-error')
  var framedNote = document.getElementById('duo-framed-note')
  var bpBody = document.getElementById('duo-bp-body')
  var bpNote = document.getElementById('duo-bp-note')
  var cssEl = document.getElementById('duo-css')
  var copyBtn = document.getElementById('duo-copy-css')
  var segBtns = Array.prototype.slice.call(document.querySelectorAll('.duo-seg-btn'))
  var island = document.getElementById('duo-island')

  // Mirror the stage's own padding and column gap so the fit scale matches
  // the box CSS reserved before this script ran.
  var STAGE_PADDING = 24
  var STAGE_GAP = 24
  // Two columns are only worth it while each panel still renders at better
  // than this fraction of full size. A fixed pixel threshold got this
  // backwards: at 820px the stacked panels drew at 50% and at 1100px the
  // two-column ones at 39%, so widening the window shrank the device.
  var MIN_SIDE_BY_SIDE = 0.55

  var slots = {
    folded: {
      slot: document.getElementById('duo-slot-folded'),
      fit: document.getElementById('duo-fit-folded'),
      shell: document.getElementById('duo-shell-folded'),
      frame: document.getElementById('duo-frame-folded'),
      caption: document.getElementById('duo-caption-folded'),
    },
    unfolded: {
      slot: document.getElementById('duo-slot-unfolded'),
      fit: document.getElementById('duo-fit-unfolded'),
      shell: document.getElementById('duo-shell-unfolded'),
      frame: document.getElementById('duo-frame-unfolded'),
      caption: document.getElementById('duo-caption-unfolded'),
    },
  }

  // Ships in the HTML tab so the tool renders something on first paint — an
  // empty frame reads as broken, and the blog embed lands on this page cold.
  var SAMPLE = [
    '<!doctype html>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<style>',
    '  :root { color-scheme: light; }',
    '  * { box-sizing: border-box; }',
    '  body { margin: 0; font: 16px/1.5 -apple-system, system-ui, sans-serif; color: #1a1a18; }',
    '  header { padding: 20px; border-bottom: 1px solid #e8e8e4; font-weight: 600; }',
    '  main { display: grid; gap: 14px; padding: 20px; grid-template-columns: 1fr; }',
    '  .card { border: 1px solid #e8e8e4; border-radius: 10px; padding: 16px; background: #fafaf8; }',
    '  .card h2 { margin: 0 0 6px; font-size: 15px; }',
    '  .card p { margin: 0; font-size: 13px; color: #6b6b63; }',
    '  .cta { margin: 0 20px 24px; padding: 14px; border-radius: 10px;',
    '         background: #c4553a; color: #fff; text-align: center; font-weight: 600; }',
    '  /* One column on the cover panel, three once the hinge opens. */',
    '  @media (min-width: 768px) { main { grid-template-columns: repeat(3, 1fr); } }',
    '</style>',
    '<header>Your layout</header>',
    '<main>',
    '  <div class="card"><h2>One</h2><p>Stacks when folded.</p></div>',
    '  <div class="card"><h2>Two</h2><p>Sits under the crease when open.</p></div>',
    '  <div class="card"><h2>Three</h2><p>Only appears in a row at 768px and up.</p></div>',
    '</main>',
    '<div class="cta">Primary action</div>',
  ].join('\n')

  var state = {
    mode: 'html',
    url: '',
    html: SAMPLE,
    view: 'folded',
    zoom: 'fit',
    rotated: false,
    crease: true,
  }

  // ── source ────────────────────────────────────────────────────────────────

  function setMode(mode) {
    state.mode = mode
    var isUrl = mode === 'url'
    tabUrl.classList.toggle('active', isUrl)
    tabHtml.classList.toggle('active', !isUrl)
    tabUrl.setAttribute('aria-selected', String(isUrl))
    tabHtml.setAttribute('aria-selected', String(!isUrl))
    setVisible(panelUrl, isUrl)
    setVisible(panelHtml, !isUrl)
    loadSource()
    persist()
  }

  function normalizeUrl(raw) {
    var value = (raw || '').trim()
    if (!value) return ''
    if (!/^https?:\/\//i.test(value)) value = 'https://' + value
    try {
      var u = new URL(value)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
      return u.href
    } catch (e) {
      return ''
    }
  }

  function showError(message) {
    if (!message) {
      errorEl.hidden = true
      errorEl.textContent = ''
      return
    }
    errorEl.hidden = false
    errorEl.innerHTML = message
  }

  function setNote(html) {
    if (!html) { framedNote.hidden = true; framedNote.innerHTML = ''; return }
    framedNote.hidden = false
    framedNote.innerHTML = html
  }

  var blockTimers = []

  function clearBlockTimers() {
    for (var i = 0; i < blockTimers.length; i++) clearTimeout(blockTimers[i])
    blockTimers = []
  }

  // A refused embed still fires `load`, and in Chromium the frame stays
  // cross-origin afterwards, so reading its location throws exactly as it
  // would for a page that loaded fine. There is no reliable client-side test
  // for the refusal, which is why the advisory below is worded as a
  // possibility rather than announced as a fact. The one case that is
  // decidable is a frame left parked on about:blank, as Firefox does; that
  // never happens for a page that really loaded, so it upgrades the wording
  // without ever firing on a working preview.
  function parkedOnBlank(frame) {
    try {
      return frame.contentWindow.location.href === 'about:blank'
    } catch (e) {
      return false
    }
  }

  function loadSource() {
    clearBlockTimers()
    showError('')
    setNote('')
    var frames = [slots.folded.frame, slots.unfolded.frame]

    if (state.mode === 'html') {
      for (var i = 0; i < frames.length; i++) {
        frames[i].removeAttribute('src')
        frames[i].setAttribute('sandbox', 'allow-scripts')
        frames[i].srcdoc = state.html
      }
      return
    }

    var href = normalizeUrl(state.url)
    if (!href) {
      for (var j = 0; j < frames.length; j++) {
        frames[j].removeAttribute('srcdoc')
        frames[j].src = 'about:blank'
      }
      if ((state.url || '').trim()) showError('That does not look like a URL. Try <code>https://example.com</code>.')
      return
    }

    for (var k = 0; k < frames.length; k++) {
      var frame = frames[k]
      frame.removeAttribute('srcdoc')
      // No allow-top-navigation: a framebusting script must not be able to
      // walk the whole tool page off to someone else's site.
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox')
      frame.src = href
    }

    var host = escapeHtml(new URL(href).hostname)
    setNote(
      'Showing <strong>' + host + '</strong>. If the panel stays blank, the site is sending ' +
      '<code>X-Frame-Options</code> or <code>frame-ancestors</code>; your browser honours that and ' +
      'nothing running in this page can override it. Paste the markup into the HTML tab instead.'
    )

    blockTimers.push(setTimeout(function () {
      var visible = state.view === 'both' ? slots.unfolded.frame : slots[state.view].frame
      if (parkedOnBlank(visible)) {
        showError(
          '<strong>' + host + ' refused to be framed.</strong> It sends <code>X-Frame-Options</code> or ' +
          '<code>frame-ancestors</code>, which your browser honours and no preview tool can override. ' +
          'Paste the page source into the HTML tab instead.'
        )
      }
    }, 2500))
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
    })
  }

  // ── geometry ──────────────────────────────────────────────────────────────

  function deviceBox(id) {
    var spec = DUO.states[id]
    var v = viewport(spec, state.rotated)
    return { w: v.w + spec.bezel * 2, h: v.h + spec.bezel * 2 }
  }

  // One scale for the whole stage, not one per panel. Side by side is the
  // point of the tool, and two panels drawn at different zooms compare the
  // wrong thing: the folded one would look wider than its 466px next to an
  // 890px panel shrunk to fit.
  function currentScale() {
    if (state.zoom !== 'fit') return parseFloat(state.zoom)
    var available = stage.clientWidth - STAGE_PADDING
    // Two columns only while each one still gets a usable width. Splitting a
    // phone-width stage in half put both panels at 16%, which is a picture of
    // a comparison rather than a comparison; under the threshold the stage's
    // own flex-wrap stacks them and each keeps the full width.
    var widest = state.view === 'both'
      ? Math.max(deviceBox('folded').w, deviceBox('unfolded').w)
      : deviceBox(state.view).w
    if (state.view === 'both') {
      var column = (available - STAGE_GAP) / 2
      if (column >= widest * MIN_SIDE_BY_SIDE) available = column
    }
    if (available <= 0) return 1
    return Math.min(1, available / widest)
  }

  function layoutOne(id, scale) {
    var spec = DUO.states[id]
    var slot = slots[id]
    var v = viewport(spec, state.rotated)
    var bezel = spec.bezel
    var box = deviceBox(id)
    var deviceW = box.w
    var deviceH = box.h

    slot.shell.style.width = deviceW + 'px'
    slot.shell.style.height = deviceH + 'px'
    slot.shell.style.padding = bezel + 'px'
    slot.shell.style.borderRadius = spec.radius + 'px'
    slot.shell.style.transform = 'scale(' + scale + ')'
    slot.frame.style.width = v.w + 'px'
    slot.frame.style.height = v.h + 'px'

    var screen = slot.shell.querySelector('.duo-screen')
    if (screen) screen.style.borderRadius = Math.max(4, spec.radius - bezel) + 'px'

    // The scaled shell is out of flow for sizing purposes, so the wrapper has
    // to carry the post-scale box or the stage collapses around it.
    slot.fit.style.width = Math.ceil(deviceW * scale) + 'px'
    slot.fit.style.height = Math.ceil(deviceH * scale) + 'px'

    slot.caption.textContent =
      spec.label + ' · ' + spec.panel + ' · ' +
      v.w + ' × ' + v.h + ' CSS px · ' + Math.round(scale * 100) + '%'
  }

  function render() {
    var showFolded = state.view === 'folded' || state.view === 'both'
    var showUnfolded = state.view === 'unfolded' || state.view === 'both'
    slots.folded.slot.hidden = !showFolded
    slots.unfolded.slot.hidden = !showUnfolded
    var scale = currentScale()
    if (showFolded) layoutOne('folded', scale)
    if (showUnfolded) layoutOne('unfolded', scale)

    // The cover panel wears the Dynamic Island the way every recent iPhone
    // does. Landscape would put it somewhere this tool has no measurement
    // for, so it comes off rather than being guessed at.
    island.hidden = state.rotated

    creaseEl.hidden = !state.crease
    creaseEl.classList.toggle('horizontal', creaseAxis(state.rotated) === 'horizontal')
    creaseBtn.classList.toggle('active', state.crease)
    creaseBtn.setAttribute('aria-pressed', String(state.crease))
    rotateBtn.classList.toggle('active', state.rotated)

    for (var i = 0; i < segBtns.length; i++) {
      segBtns[i].classList.toggle('active', segBtns[i].dataset.view === state.view)
    }

    renderStats()
  }

  // The stats row describes one panel. In side-by-side there is no single
  // answer, so report the state that dominates the layout decision.
  function statsFor() {
    return state.view === 'folded' ? DUO.states.folded : DUO.states.unfolded
  }

  function renderStats() {
    var spec = statsFor()
    var forEl = document.getElementById('duo-stats-for')
    if (forEl) forEl.textContent = spec.label.toLowerCase()
    var v = viewport(spec, state.rotated)
    var p = physical(spec, state.rotated)
    document.getElementById('duo-stat-css').textContent = v.w + ' × ' + v.h
    document.getElementById('duo-stat-px').textContent = p.w + ' × ' + p.h
    document.getElementById('duo-stat-aspect').textContent = aspectLabel(v.w, v.h)
    document.getElementById('duo-stat-ppi').textContent = ppi(spec) + ' ppi'
  }

  // ── breakpoints ───────────────────────────────────────────────────────────

  function tierCells(active, top) {
    if (!active.length) return 'base (unprefixed)'
    return active.map(function (t) { return '<code>' + t.label + '</code>' }).join(' ') +
      ' <span class="duo-skip">top: ' + top.label + '</span>'
  }

  function renderBreakpoints() {
    var rows = foldReport(state.rotated)
    var f = viewport(DUO.states.folded, state.rotated).w
    var u = viewport(DUO.states.unfolded, state.rotated).w

    var head = bpBody.parentElement.querySelector('thead tr')
    if (head) {
      head.children[1].textContent = 'Folded (' + f + 'px)'
      head.children[2].textContent = 'Unfolded (' + u + 'px)'
    }

    bpBody.innerHTML = rows.map(function (r) {
      // Rotating narrows the viewport, so the hinge takes tiers away instead
      // of adding them. Showing the removals under an "switched on" heading
      // would be the same mistake in the other direction.
      var moved = r.activated.length ? r.activated : r.deactivated
      var cell = moved.length
        ? moved.map(function (x) { return '<code>' + x + '</code>' }).join(', ')
        : '\u2014'
      return '<tr><td>' + r.name + '</td><td>' +
        tierCells(r.foldedActive, r.foldedTop) + '</td><td>' +
        tierCells(r.unfoldedActive, r.unfoldedTop) + '</td><td class="duo-skip">' + cell + '</td></tr>'
    }).join('')

    var headCell = head && head.children[3]
    if (headCell) {
      headCell.textContent = rows.some(function (r) { return r.activated.length })
        ? 'Switched on by the hinge'
        : 'Switched off by the hinge'
    }

    var current = ladderReport(viewport(statsFor(), state.rotated).w)
    var parts = current.map(function (c) {
      return c.name + ' is on ' + (c.top ? c.top.label : 'base styles')
    })

    var delta = foldDelta(state.rotated)
    var on = rows[0].activated
    var off = rows[0].deactivated
    var moved = on.length ? on : off
    var verb = delta >= 0 ? 'widens' : 'narrows'

    // Singular and plural read differently here, and "rather than one at a
    // time" only means anything when more than one tier moves at once.
    var tail
    if (!moved.length) {
      tail = 'no framework tier changes state.'
    } else {
      var names = moved.map(function (x) { return '<code>' + x + '</code>' }).join(' and ')
      if (on.length) {
        tail = moved.length > 1
          ? names + ' switch on together rather than one at a time, the way a resizing window would cross them. ' +
            'Because <code>min-width</code> queries stack, both stay live at this width, with the wider one winning where they disagree.'
          : names + ' switches on, and stays live at every wider tier above it.'
      } else {
        tail = moved.length > 1
          ? names + ' switch off together.'
          : names + ' switches off.'
      }
    }

    bpNote.innerHTML =
      '<strong>At the viewport shown above,</strong> ' + parts.join(' and ') + '. ' +
      'Opening the hinge ' + verb + ' the page by ' + Math.abs(delta) + ' CSS pixels in one step, so ' + tail
  }

  // ── state ─────────────────────────────────────────────────────────────────

  function persist() {
    if (!window.HashState) return
    window.HashState.save({
      m: state.mode === 'url' ? 'url' : '',
      u: state.mode === 'url' ? state.url : '',
      v: state.view === 'folded' ? '' : state.view,
      z: state.zoom === 'fit' ? '' : state.zoom,
      r: state.rotated ? '1' : '',
      c: state.crease ? '' : '0',
    })
  }

  function restore() {
    if (!window.HashState) return
    var s = window.HashState.parse()
    if (s.v === 'unfolded' || s.v === 'both') state.view = s.v
    if (s.z) state.zoom = s.z
    if (s.r === '1') state.rotated = true
    if (s.c === '0') state.crease = false
    if (s.u) { state.url = s.u; state.mode = 'url' }
    else if (s.m === 'url') state.mode = 'url'
  }

  // ── wiring ────────────────────────────────────────────────────────────────

  tabUrl.addEventListener('click', function () { setMode('url') })
  tabHtml.addEventListener('click', function () { setMode('html') })

  loadBtn.addEventListener('click', function () {
    state.url = urlInput.value
    loadSource()
    persist()
  })
  urlInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); loadBtn.click() }
  })

  var htmlDebounce = window.HashState ? window.HashState.debounce : function (fn) { return fn }
  htmlInput.addEventListener('input', htmlDebounce(function () {
    state.html = htmlInput.value
    if (state.mode === 'html') loadSource()
  }, 400))

  for (var i = 0; i < segBtns.length; i++) {
    segBtns[i].addEventListener('click', function (e) {
      state.view = e.currentTarget.dataset.view
      render(); renderBreakpoints(); persist()
    })
  }

  zoomSel.addEventListener('change', function () { state.zoom = zoomSel.value; render(); persist() })
  rotateBtn.addEventListener('click', function () { state.rotated = !state.rotated; render(); renderBreakpoints(); persist() })
  creaseBtn.addEventListener('click', function () { state.crease = !state.crease; render(); persist() })

  var resizeTimer
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(render, 120)
  })

  cssEl.textContent = foldCss()
  attachCopyButton(copyBtn, function () { return cssEl.textContent })

  restore()
  htmlInput.value = state.html
  urlInput.value = state.url
  zoomSel.value = state.zoom
  setMode(state.mode)
  render()
  renderBreakpoints()
})()

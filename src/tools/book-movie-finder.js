import { setVisible, attachCopyButton } from './tool-utils.js'
import { parse as parseHash, save as saveHash } from './hash-state.js'
import { search, buildResult, safeSourceUrl } from './book-movie-core.js'

;(function () {
  var root = document.getElementById('bmf')
  var data = window.__mbData
  if (!root || !data) return

  var input = document.getElementById('bmf-q')
  var list = document.getElementById('bmf-list')
  var empty = document.getElementById('bmf-empty')
  var card = document.getElementById('bmf-result')
  var placeholder = document.getElementById('bmf-placeholder')
  var copyBtn = document.getElementById('bmf-copy')

  var results = []
  var active = -1
  var current = null

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  function outLink(url, text) {
    var href = safeSourceUrl(url)
    if (!href) return el('span', null, text)
    var a = el('a', 'bmf-out', text)
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener'
    return a
  }

  function label(m) {
    return m.title + (m.year ? ' (' + m.year + ')' : '')
  }

  // ── Suggestions ──
  function renderList() {
    list.textContent = ''
    var q = input.value.trim()
    setVisible(empty, q.length > 0 && results.length === 0)
    if (!results.length) {
      setVisible(list, false)
      input.setAttribute('aria-expanded', 'false')
      return
    }
    results.forEach(function (m, i) {
      var li = el('li', 'bmf-opt' + (i === active ? ' active' : ''))
      li.id = 'bmf-opt-' + i
      li.setAttribute('role', 'option')
      li.setAttribute('aria-selected', i === active ? 'true' : 'false')
      li.appendChild(el('span', 'bmf-opt-title', label(m)))
      li.appendChild(el('span', 'bmf-opt-meta', (m.type === 'series' ? 'Series' : 'Movie') + (m.book ? ' · ' + m.book : '')))
      li.addEventListener('mousedown', function (e) {
        e.preventDefault()
        choose(m.slug)
      })
      list.appendChild(li)
    })
    setVisible(list, true)
    input.setAttribute('aria-expanded', 'true')
    input.setAttribute('aria-activedescendant', active >= 0 ? 'bmf-opt-' + active : '')
  }

  function onInput() {
    results = search(data, input.value, 8)
    active = results.length ? 0 : -1
    renderList()
  }

  function closeList() {
    results = []
    active = -1
    setVisible(list, false)
    setVisible(empty, false)
    input.setAttribute('aria-expanded', 'false')
  }

  input.addEventListener('input', onInput)
  input.addEventListener('focus', function () { if (input.value.trim()) onInput() })
  input.addEventListener('blur', function () { setTimeout(closeList, 120) })
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault()
      active = (active + 1) % results.length
      renderList()
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault()
      active = (active - 1 + results.length) % results.length
      renderList()
    } else if (e.key === 'Enter') {
      if (active >= 0 && results[active]) {
        e.preventDefault()
        choose(results[active].slug)
      }
    } else if (e.key === 'Escape') {
      closeList()
    }
  })

  // ── Result card ──
  function renderResult(r) {
    var m = r.movie
    var saga = r.saga
    var body = document.getElementById('bmf-result-body')
    body.textContent = ''

    body.appendChild(el('p', 'bmf-eyebrow', (m.type === 'series' ? 'Series' : 'Movie') + (m.year ? ' · ' + m.year : '')))
    body.appendChild(el('h2', 'bmf-q-title', 'What book is ' + label(m) + ' based on?'))

    if (m.book) {
      var book = el('p', 'bmf-book')
      book.appendChild(el('strong', null, m.book))
      if (m.bookYear) book.appendChild(document.createTextNode(' (' + m.bookYear + ')'))
      if (m.author) book.appendChild(document.createTextNode(' by ' + m.author))
      body.appendChild(book)
    }
    body.appendChild(el('p', 'bmf-answer', m.answer || ''))

    if (saga && r.position) {
      var badge = el('p', 'bmf-badge', 'Book ' + r.position + ' of ' + r.total + ' in ' + saga.name)
      body.appendChild(badge)
    }

    if (saga && r.order.length > 1) {
      body.appendChild(el('h3', 'bmf-h3', saga.name + ' books in reading order'))
      var ol = el('ol', 'bmf-order')
      r.order.forEach(function (b) {
        var li = el('li', b.current ? 'current' : '')
        var head = el('div', 'bmf-order-head')
        head.appendChild(el('span', 'bmf-order-title', b.title))
        if (b.year) head.appendChild(el('span', 'bmf-order-year', b.year))
        if (b.current) head.appendChild(el('span', 'bmf-order-here', 'this one'))
        li.appendChild(head)
        if (b.adaptations.length) {
          var tags = el('div', 'bmf-tags')
          b.adaptations.forEach(function (a) {
            var t = el('button', 'bmf-tag' + (a.slug === m.slug ? ' on' : ''), a.title + (a.year ? ' (' + a.year + ')' : ''))
            t.type = 'button'
            t.addEventListener('click', function () { choose(a.slug) })
            tags.appendChild(t)
          })
          li.appendChild(tags)
        }
        ol.appendChild(li)
      })
      body.appendChild(ol)
    }

    if (r.next) {
      body.appendChild(el('p', 'bmf-next', 'Read next: ' + r.next.title + (r.next.year ? ' (' + r.next.year + ')' : '')))
    }

    var links = el('p', 'bmf-links')
    if (saga) {
      links.appendChild(outLink(saga.url, saga.name + ' books in order'))
      links.appendChild(document.createTextNode(' · '))
    }
    links.appendChild(outLink(m.url, 'the book behind ' + m.title))
    if (saga && saga.authorUrl) {
      links.appendChild(document.createTextNode(' · '))
      links.appendChild(outLink(saga.authorUrl, saga.author + ' books in order'))
    }
    links.appendChild(document.createTextNode(' on MoviesBooks'))
    body.appendChild(links)

    setVisible(placeholder, false)
    setVisible(card, true)
  }

  function choose(slug, opts) {
    var r = buildResult(data, slug)
    if (!r) return
    current = r
    input.value = r.movie.title
    closeList()
    renderResult(r)
    saveHash({ m: slug })
    if (!(opts && opts.silent)) {
      var top = card.getBoundingClientRect().top
      if (top < 0 || top > window.innerHeight - 80) card.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  attachCopyButton(copyBtn, function () {
    if (!current) return ''
    var m = current.movie
    var text = m.answer || ''
    if (current.saga && current.position) {
      text += ' Reading order: ' + current.order.map(function (b, i) { return (i + 1) + '. ' + b.title }).join(', ') + '.'
    }
    return text + ' Source: ' + m.url
  })

  // Chips and the browse list are server-rendered buttons with data-slug.
  root.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-slug]')
    if (!t || !root.contains(t)) return
    e.preventDefault()
    choose(t.getAttribute('data-slug'))
  })
  document.querySelectorAll('.bmf-browse [data-slug]').forEach(function (b) {
    b.addEventListener('click', function (e) {
      e.preventDefault()
      choose(b.getAttribute('data-slug'))
    })
  })

  var start = parseHash().m
  if (start) choose(start, { silent: true })
})()

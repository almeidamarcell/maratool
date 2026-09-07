import { copyWithFeedback } from './tool-utils.js'
;(function () {
  var message = document.getElementById('hmac-message')
  var secret = document.getElementById('hmac-secret')
  var algo = document.getElementById('hmac-algo')
  var output = document.getElementById('hmac-output')
  var copyBtn = document.getElementById('hmac-copy')

  // Two awaited crypto.subtle calls per keystroke: without this guard a slow
  // earlier run lands after a newer one and leaves a stale HMAC on screen.
  var updateSeq = 0

  async function update() {
    var seq = ++updateSeq
    var msg = message.value
    var key = secret.value
    if (!msg || !key) {
      output.textContent = '—'
      return
    }
    try {
      var enc = new TextEncoder()
      var cryptoKey = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: algo.value }, false, ['sign'])
      var sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(msg))
      if (seq !== updateSeq) return
      var hex = Array.from(new Uint8Array(sig)).map(function (b) { return b.toString(16).padStart(2, '0') }).join('')
      output.textContent = hex
    } catch (e) {
      if (seq !== updateSeq) return
      output.textContent = 'Error: ' + e.message
    }
  }

  ;[message, secret, algo].forEach(function (el) {
    el.addEventListener('input', update)
    el.addEventListener('change', update)
  })

  copyBtn.addEventListener('click', function () {
    if (output.textContent === '—') return
    copyWithFeedback(copyBtn, output.textContent, { idle: 'Copy' })
  })
})()

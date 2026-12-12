import { setVisible, copyWithFeedback, attachCopyButton } from './tool-utils.js'
import { detectPayloadType, parseWifi, safeHref, pickDecodeScale } from './qr-scanner-core.js'

;(function () {
  var root = document.getElementById('qrs')
  if (!root) return

  var isEmbed = new URLSearchParams(location.search).get('embed') === '1'

  // ── Elements ────────────────────────────────────────────────────────────
  var tabs = root.querySelectorAll('.qrs-tab')
  var panelImage = document.getElementById('qrs-panel-image')
  var panelCamera = document.getElementById('qrs-panel-camera')

  var dropzone = document.getElementById('qrs-dropzone')
  var fileInput = document.getElementById('qrs-file')
  var browseBtn = document.getElementById('qrs-browse')
  var pasteBtn = document.getElementById('qrs-paste')

  var video = document.getElementById('qrs-video')
  var camMsg = document.getElementById('qrs-video-msg')
  var camStartBtn = document.getElementById('qrs-cam-start')
  var camFlipBtn = document.getElementById('qrs-cam-flip')

  var errorEl = document.getElementById('qrs-error')
  var badgeEl = document.getElementById('qrs-badge')
  var waitingEl = document.getElementById('qrs-waiting')
  var resultTextEl = document.getElementById('qrs-result-text')
  var copyBtn = document.getElementById('qrs-copy')
  var openLink = document.getElementById('qrs-open')

  var wifiBox = document.getElementById('qrs-wifi')
  var wifiSsid = document.getElementById('qrs-wifi-ssid')
  var wifiPass = document.getElementById('qrs-wifi-pass')
  var wifiPassRow = document.getElementById('qrs-wifi-pass-row')
  var wifiMeta = document.getElementById('qrs-wifi-meta')

  var historyBox = document.getElementById('qrs-history')
  var historyList = document.getElementById('qrs-history-list')

  // A single reused canvas for every decode pass, on either input path.
  var scanCanvas = document.createElement('canvas')
  var scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true })

  var currentResult = null

  // ── jsQR lazy loader ──────────────────────────────────────────────────
  // Vendored, not from a CDN: this page's whole promise is that images and
  // camera frames never leave the device, so it must not pull runtime code
  // off a third party. Injected on first decode so it stays off first paint.
  var qrLoader = null
  function loadQrEngine() {
    if (qrLoader) return qrLoader
    qrLoader = new Promise(function (resolve, reject) {
      if (window.jsQR) return resolve(window.jsQR)
      var s = document.createElement('script')
      s.src = '/vendor/jsqr.js'
      // Clear the cache before rejecting so a transient failure doesn't brick
      // every later decode — the next attempt re-injects the script.
      function fail() { qrLoader = null; reject(new Error('decoder failed to load')) }
      s.onload = function () {
        if (window.jsQR) resolve(window.jsQR)
        else fail()
      }
      s.onerror = fail
      document.head.appendChild(s)
    })
    return qrLoader
  }

  // ── State helpers ─────────────────────────────────────────────────────
  function showError(msg, html) {
    if (!msg && !html) { setVisible(errorEl, false); return }
    if (html) errorEl.innerHTML = html
    else errorEl.textContent = msg
    setVisible(errorEl, true)
  }

  function setWaiting(text) {
    waitingEl.textContent = text
    setVisible(waitingEl, true)
    setVisible(resultTextEl, false)
    setVisible(badgeEl, false)
    setVisible(wifiBox, false)
    setVisible(openLink, false)
    openLink.removeAttribute('href')
    copyBtn.disabled = true
  }

  // ── Rendering a decoded result ────────────────────────────────────────
  function showResult(text, addToHistory) {
    if (text == null) return
    showError('')
    currentResult = text

    // safeHref is the single source of truth for "is this a link": if it
    // returns an href the payload is a real http/https URL, so the badge and
    // the Open link button always agree (e.g. on scheme-only "https:x" forms
    // the plain prefix check would miss).
    var href = safeHref(text)
    var info = href ? { type: 'url', label: 'URL' } : detectPayloadType(text)

    badgeEl.textContent = info.label
    setVisible(badgeEl, true)

    // textContent only — a decoded payload is untrusted input and never
    // becomes HTML.
    resultTextEl.textContent = text
    setVisible(resultTextEl, true)
    setVisible(waitingEl, false)
    copyBtn.disabled = false

    // We never auto-navigate; the user clicks Open link.
    if (href) {
      openLink.href = href
      setVisible(openLink, true)
    } else {
      openLink.removeAttribute('href')
      setVisible(openLink, false)
    }

    if (info.type === 'wifi') renderWifi(parseWifi(text))
    else setVisible(wifiBox, false)

    if (addToHistory !== false) pushHistory(text, info.label)
  }

  function renderWifi(w) {
    wifiSsid.textContent = w.ssid || '(none)'
    if (wifiSsidCopy) setVisible(wifiSsidCopy, !!w.ssid) // don't copy "(none)"
    if (w.password) {
      wifiPass.textContent = w.password
      setVisible(wifiPassRow, true)
    } else {
      wifiPass.textContent = ''
      setVisible(wifiPassRow, false)
    }
    var enc = w.encryption === 'NOPASS' ? 'Open network' : w.encryption + ' encryption'
    wifiMeta.textContent = enc + (w.hidden ? ' · hidden network' : '')
    setVisible(wifiBox, true)
  }

  // ── History (session memory only, never persisted) ────────────────────
  var history = []
  function pushHistory(text, label) {
    if (history.length && history[0].text === text) return // dedupe consecutive
    history.unshift({ text: text, label: label })
    if (history.length > 20) history.pop()
    renderHistory()
  }
  function renderHistory() {
    if (!history.length) { setVisible(historyBox, false); return }
    historyList.textContent = ''
    history.forEach(function (item) {
      var li = document.createElement('li')
      var btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'qrs-history-item'
      var tag = document.createElement('span')
      tag.className = 'qrs-history-tag'
      tag.textContent = item.label
      var val = document.createElement('span')
      val.className = 'qrs-history-val'
      val.textContent = item.text // textContent — never innerHTML
      btn.appendChild(tag)
      btn.appendChild(val)
      btn.addEventListener('click', function () { showResult(item.text, false) })
      li.appendChild(btn)
      historyList.appendChild(li)
    })
    setVisible(historyBox, true)
  }

  // ── Decode primitives ─────────────────────────────────────────────────
  function drawableSize(d) {
    return {
      w: d.videoWidth || d.naturalWidth || d.width || 0,
      h: d.videoHeight || d.naturalHeight || d.height || 0,
    }
  }

  function decodeAtScale(drawable, sz, scale, mode) {
    if (!window.jsQR) return null
    var w = Math.max(1, Math.round(sz.w * scale))
    var h = Math.max(1, Math.round(sz.h * scale))
    scanCanvas.width = w
    scanCanvas.height = h
    try {
      scanCtx.drawImage(drawable, 0, 0, w, h)
      var img = scanCtx.getImageData(0, 0, w, h)
      var code = window.jsQR(img.data, w, h, { inversionAttempts: mode })
      return code && code.data != null ? code : null
    } catch (e) {
      return null
    }
  }

  // Still images: try a downscaled pass first (fast, and it keeps huge
  // screenshots under the mobile canvas ceiling), then a near-native pass for
  // a small code inside a large image that blurred away when shrunk.
  function decodeStill(drawable) {
    var sz = drawableSize(drawable)
    if (!sz.w || !sz.h) return null
    var s1 = pickDecodeScale(sz.w, sz.h, 1000)
    var r = decodeAtScale(drawable, sz, s1, 'attemptBoth')
    if (r) return r
    var s2 = pickDecodeScale(sz.w, sz.h, 3000)
    if (s2 === s1) return null // same pixels — no point decoding twice
    return decodeAtScale(drawable, sz, s2, 'attemptBoth')
  }

  // ── Image input ────────────────────────────────────────────────────────
  var HEIC_RE = /\.(heic|heif)$/i
  function isHeic(file) {
    return HEIC_RE.test(file.name || '') || /image\/hei[cf]/i.test(file.type || '')
  }
  function looksLikeImage(file) {
    return /^image\//.test(file.type || '') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '')
  }

  function loadDrawable(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file).catch(function () { return loadViaImg(file) })
    }
    return loadViaImg(file)
  }
  function loadViaImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file)
      var img = new Image()
      // Revoke on BOTH paths — the error path is where the blob would leak.
      img.onload = function () { URL.revokeObjectURL(url); resolve(img) }
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('image decode failed')) }
      img.src = url
    })
  }
  function closeDrawable(d) {
    if (d && typeof d.close === 'function') d.close()
  }

  var decodeSeq = 0
  function handleFile(file) {
    if (!file) return
    showError('')
    if (isHeic(file)) {
      showError(null, 'That looks like an iPhone HEIC photo. Convert it first with the <a href="/web-tools/heic-to-jpg/">HEIC to JPG</a> tool, then scan the result.')
      return
    }
    if (!looksLikeImage(file)) {
      showError('That is not an image. Drop a PNG, JPG, WEBP, GIF, or BMP of a QR code.')
      return
    }
    var seq = ++decodeSeq
    setWaiting('Decoding…')
    loadQrEngine()
      .then(function () { return loadDrawable(file) })
      .then(function (drawable) {
        if (seq !== decodeSeq) { closeDrawable(drawable); return }
        var code = decodeStill(drawable)
        closeDrawable(drawable)
        if (seq !== decodeSeq) return
        if (code) showResult(code.data)
        else {
          setWaiting('Waiting for a QR code…')
          showError('No QR code found in that image. Try a sharper crop, or one where the code fills more of the frame.')
        }
      })
      .catch(function () {
        if (seq !== decodeSeq) return
        setWaiting('Waiting for a QR code…')
        showError('Could not read that image file.')
      })
  }

  // ── Camera input ──────────────────────────────────────────────────────
  var camActive = false
  var camToken = 0 // bumped on every start AND stop, so a pending getUserMedia
  //                  that resolves late knows it is stale and cleans itself up.
  var currentStream = null
  var rafId = null
  var lastDecode = 0
  var facing = 'environment'
  var camInvert = false // alternate inversion per frame so live white-on-black
  //                       codes decode too, without doubling per-frame cost.

  function setCamMsg(text) {
    if (!camMsg) return
    camMsg.textContent = text
    setVisible(camMsg, !!text)
  }

  function stopStreamTracks(stream) {
    if (stream) stream.getTracks().forEach(function (t) { t.stop() })
  }

  function stopCamera() {
    camActive = false
    camToken++
    if (rafId) { cancelAnimationFrame(rafId); rafId = null }
    stopStreamTracks(currentStream)
    currentStream = null
    if (video) video.srcObject = null
    if (camStartBtn) camStartBtn.textContent = 'Start camera'
    setVisible(camFlipBtn, false)
    setCamMsg('Camera is off. Press Start camera to scan.')
  }

  function tick() {
    if (!camActive) return
    rafId = requestAnimationFrame(tick)
    var now = Date.now()
    if (now - lastDecode < 150) return // throttle: don't decode every frame
    if (video.readyState < 2 || !video.videoWidth) return // no frame yet
    lastDecode = now
    var mode = camInvert ? 'onlyInvert' : 'dontInvert'
    camInvert = !camInvert
    var code = decodeAtScale(
      video,
      { w: video.videoWidth, h: video.videoHeight },
      pickDecodeScale(video.videoWidth, video.videoHeight, 640),
      mode
    )
    if (code) {
      var data = code.data
      stopCamera()
      showResult(data)
    }
  }

  function cameraError(err) {
    var name = err && err.name
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      showError('Camera access was blocked. Allow the camera in your browser and press Start camera again.')
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      showError('No camera was found on this device. Use the Scan image tab instead.')
    } else if (name === 'NotReadableError') {
      showError('The camera is in use by another app. Close it and try again.')
    } else {
      showError('Could not start the camera. Use the Scan image tab instead.')
    }
    setCamMsg('Camera is off. Press Start camera to scan.')
  }

  function startCamera() {
    showError('')
    if (isEmbed) {
      setCamMsg('')
      showError(null, 'Camera scanning needs the full page. <a href="/web-tools/qr-code-scanner/" target="_blank" rel="noopener">Open the QR scanner</a> to use your camera.')
      return
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showError('Your browser can only use the camera over a secure (https) connection. Use the Scan image tab instead.')
      return
    }
    var token = ++camToken
    camStartBtn.disabled = true
    setCamMsg('Starting camera…')
    loadQrEngine()
      .then(function () {
        return navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing },
          audio: false,
        })
      })
      .then(function (stream) {
        // User hit Stop / switched tabs while the permission prompt was open.
        if (token !== camToken) { stopStreamTracks(stream); return }
        currentStream = stream
        video.srcObject = stream
        var playing = video.play()
        var settled = playing && playing.then ? playing : Promise.resolve()
        return settled.then(function () {
          if (token !== camToken) { stopCamera(); return }
          camActive = true
          setCamMsg('')
          camStartBtn.textContent = 'Stop camera'
          maybeShowFlip()
          lastDecode = 0
          rafId = requestAnimationFrame(tick)
        }, function (err) {
          // Autoplay blocked: release the camera instead of leaving it live
          // but idle with the indicator light on.
          if (token === camToken) { stopCamera(); cameraError(err) }
        })
      })
      .catch(function (err) { if (token === camToken) cameraError(err) })
      .then(function () { camStartBtn.disabled = false }, function () { camStartBtn.disabled = false })
  }

  // Show the flip button only when there is more than one video input. Labels
  // are blank before permission is granted, so we can only count reliably now.
  function maybeShowFlip() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return
    navigator.mediaDevices.enumerateDevices().then(function (devices) {
      var cams = devices.filter(function (d) { return d.kind === 'videoinput' })
      setVisible(camFlipBtn, cams.length > 1)
    }).catch(function () {})
  }

  function toggleCamera() {
    if (camActive) stopCamera()
    else startCamera()
  }

  function flipCamera() {
    facing = facing === 'environment' ? 'user' : 'environment'
    if (camActive) { stopCamera(); startCamera() }
  }

  // ── Tabs ──────────────────────────────────────────────────────────────
  function activateTab(name) {
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-tab') === name
      t.classList.toggle('active', on)
      t.setAttribute('aria-selected', on ? 'true' : 'false')
    })
    var image = name === 'image'
    setVisible(panelImage, image)
    setVisible(panelCamera, !image)
    // Leaving the camera tab must release the camera.
    if (image) stopCamera()
  }

  // ── Wiring ────────────────────────────────────────────────────────────
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { activateTab(t.getAttribute('data-tab')) })
  })

  browseBtn.addEventListener('click', function () { fileInput.click() })
  dropzone.addEventListener('click', function () { fileInput.click() })
  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0])
    fileInput.value = '' // allow re-selecting the same file
  })

  ;['dragenter', 'dragover'].forEach(function (ev) {
    dropzone.addEventListener(ev, function (e) {
      e.preventDefault()
      dropzone.classList.add('dragover')
    })
  })
  ;['dragleave', 'dragend'].forEach(function (ev) {
    dropzone.addEventListener(ev, function () { dropzone.classList.remove('dragover') })
  })
  dropzone.addEventListener('drop', function (e) {
    e.preventDefault()
    dropzone.classList.remove('dragover')
    var files = e.dataTransfer && e.dataTransfer.files
    if (files && files[0]) handleFile(files[0])
  })

  // Paste a screenshot (Ctrl/Cmd+V) anywhere on the page, except while the
  // user is typing in a field.
  function fileFromClipboard(data) {
    if (!data) return null
    var items = data.items || []
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
        var f = items[i].getAsFile()
        if (f) return f
      }
    }
    var files = data.files || []
    for (var j = 0; j < files.length; j++) {
      if (/^image\//.test(files[j].type)) return files[j]
    }
    return null
  }
  function onPaste(e) {
    var tag = e.target && e.target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return
    var file = fileFromClipboard(e.clipboardData)
    if (!file) return
    e.preventDefault()
    activateTab('image')
    handleFile(file)
  }
  document.addEventListener('paste', onPaste)
  pasteBtn.addEventListener('click', function () {
    // navigator.clipboard.read is gated and often unavailable; the keyboard
    // paste path above is the reliable one, so nudge the user toward it.
    showError('Copy a QR image, then press Ctrl or ⌘ + V anywhere on this page to scan it.')
  })

  camStartBtn.addEventListener('click', toggleCamera)
  if (camFlipBtn) camFlipBtn.addEventListener('click', flipCamera)

  attachCopyButton(copyBtn, function () { return currentResult || '' })
  var wifiSsidCopy = document.getElementById('qrs-wifi-ssid-copy')
  var wifiPassCopy = document.getElementById('qrs-wifi-pass-copy')
  if (wifiSsidCopy) wifiSsidCopy.addEventListener('click', function () { copyWithFeedback(wifiSsidCopy, wifiSsid.textContent) })
  if (wifiPassCopy) wifiPassCopy.addEventListener('click', function () { copyWithFeedback(wifiPassCopy, wifiPass.textContent) })

  // Release the camera on navigation (bfcache keeps a live stream — and the
  // camera light — on across back/forward) and when the tab is hidden.
  window.addEventListener('pagehide', stopCamera)
  document.addEventListener('visibilitychange', function () { if (document.hidden) stopCamera() })

  // Initial state.
  setWaiting('Waiting for a QR code…')
})()

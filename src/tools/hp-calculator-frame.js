// Fits the calculator frame on /hp-12c-calculator/ and /hp-15c-calculator/ to
// the page inside it. The framed app (apps/hp-calculators, built into
// public/hp-calculators/) posts its height on load and whenever its layout
// changes: the panels toggle, the shortcuts map opens, the width reflows.
const FRAME_HEIGHT_MESSAGE = 'hp-calculator:height'
const MIN_HEIGHT = 320

const frame = document.getElementById('hp-calc-frame')
if (frame) {
  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin || e.source !== frame.contentWindow) return
    const data = e.data
    if (!data || data.type !== FRAME_HEIGHT_MESSAGE || typeof data.height !== 'number') return
    frame.style.height = `${Math.max(MIN_HEIGHT, Math.ceil(data.height))}px`
  })
}

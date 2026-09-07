import { copyWithFeedback } from './tool-utils.js'
import { beautifyHtml } from './html-format-core.js'

;(function () {
  var input = document.getElementById('hbea-input')
  var output = document.getElementById('hbea-output')
  var copy = document.getElementById('hbea-copy')

  function update() { output.textContent = beautifyHtml(input.value) }
  input.addEventListener('input', update)
  copy.addEventListener('click', function () {
    copyWithFeedback(copy, output.textContent, { idle: 'Copy' })
  })
  update()
})()

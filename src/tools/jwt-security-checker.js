import { escapeHtml } from './tool-utils.js'
import { auditJwt } from './jwt-security-core.js'

;(function () {
  var input = document.getElementById('jws-input')
  var risk = document.getElementById('jws-risk')
  var issues = document.getElementById('jws-issues')

  function update() {
    var r = auditJwt(input.value)
    if (r.error) {
      risk.textContent = '—'
      issues.innerHTML = '<li class="error-state">' + escapeHtml(r.error) + '</li>'
      return
    }
    risk.textContent = r.risk.toUpperCase()
    issues.innerHTML = r.issues.length
      ? r.issues.map(function (i) {
        return '<li><strong>' + escapeHtml(i.severity) + '</strong> — ' + escapeHtml(i.message) + '</li>'
      }).join('')
      : '<li>No security issues detected.</li>'
  }

  input.addEventListener('input', update)
  update()
})()

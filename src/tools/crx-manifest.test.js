import { describe, it, expect } from 'vitest'
import { analyzeManifest, explainPermission, classifyHosts, resolveMessage, PERMISSIONS } from './crx-manifest.js'

describe('explainPermission', () => {
  it('explains a permission in one plain sentence', () => {
    const out = explainPermission('tabs')
    expect(out.known).toBe(true)
    expect(out.explanation).toMatch(/tab/i)
  })
  it('passes an unknown permission through instead of dropping it', () => {
    const out = explainPermission('someFuturePermission')
    expect(out.known).toBe(false)
    expect(out.id).toBe('someFuturePermission')
    expect(out.explanation).toMatch(/not a permission this tool recognises/i)
  })
  it('treats a URL pattern in the permissions array as a host permission', () => {
    expect(explainPermission('*://*/*').isHost).toBe(true)
  })
  it('covers the permissions that carry real capability', () => {
    for (const id of ['webRequest', 'debugger', 'nativeMessaging', 'cookies', 'proxy', 'management', 'scripting', 'clipboardRead']) {
      expect(PERMISSIONS[id], id).toBeTruthy()
    }
  })
})

describe('resolveMessage', () => {
  const messages = { extName: { message: 'Shiny Extension' }, extDesc: { message: 'Does things' } }

  it('resolves a localisation placeholder to the real string', () => {
    expect(resolveMessage('__MSG_extName__', messages)).toBe('Shiny Extension')
  })
  it('matches the message name case-insensitively, as Chrome does', () => {
    expect(resolveMessage('__MSG_EXTNAME__', messages)).toBe('Shiny Extension')
  })
  it('leaves a plain name alone', () => {
    expect(resolveMessage('Shiny Extension', messages)).toBe('Shiny Extension')
  })
  it('keeps the placeholder when the bundle has no such key', () => {
    expect(resolveMessage('__MSG_missing__', messages)).toBe('__MSG_missing__')
  })
  it('keeps the placeholder when there is no bundle at all', () => {
    expect(resolveMessage('__MSG_extName__', null)).toBe('__MSG_extName__')
  })
  it('survives a bundle entry with no message field', () => {
    expect(resolveMessage('__MSG_extName__', { extName: {} })).toBe('__MSG_extName__')
  })
})

describe('classifyHosts', () => {
  it('separates whole-web access from specific sites', () => {
    const out = classifyHosts(['<all_urls>', 'https://example.com/*', '*://*/*'])
    expect(out.broad).toEqual(['<all_urls>', '*://*/*'])
    expect(out.specific).toEqual(['https://example.com/*'])
  })
  it('counts a bare scheme wildcard as broad', () => {
    expect(classifyHosts(['https://*/*']).broad).toHaveLength(1)
  })
  it('returns empty lists for no input', () => {
    expect(classifyHosts(undefined)).toEqual({ broad: [], specific: [] })
  })
})

describe('analyzeManifest', () => {
  const mv3 = {
    manifest_version: 3,
    name: 'Test Extension',
    version: '1.4.2',
    description: 'Does a thing',
    permissions: ['storage', 'tabs', 'webRequest'],
    host_permissions: ['<all_urls>'],
    background: { service_worker: 'sw.js' },
    content_scripts: [{ matches: ['https://mail.google.com/*'], js: ['inject.js'], run_at: 'document_idle' }],
    content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval'" },
    update_url: 'https://clients2.google.com/service/update2/crx',
  }

  it('reads the headline fields', () => {
    const out = analyzeManifest(mv3)
    expect(out.error).toBe(null)
    expect(out.name).toBe('Test Extension')
    expect(out.version).toBe('1.4.2')
    expect(out.manifestVersion).toBe(3)
  })

  it('accepts a JSON string as well as an object', () => {
    expect(analyzeManifest(JSON.stringify(mv3)).name).toBe('Test Extension')
  })

  it('explains every declared permission', () => {
    const out = analyzeManifest(mv3)
    expect(out.permissions.map((p) => p.id)).toEqual(['storage', 'tabs', 'webRequest'])
    expect(out.permissions.every((p) => p.explanation.length > 10)).toBe(true)
  })

  it('classifies host permissions from the MV3 key', () => {
    expect(analyzeManifest(mv3).hostPermissions.broad).toEqual(['<all_urls>'])
  })

  it('takes host permissions out of the MV2 permissions array', () => {
    const out = analyzeManifest({
      manifest_version: 2,
      name: 'Old',
      version: '1',
      permissions: ['tabs', 'https://example.com/*', '<all_urls>'],
    })
    expect(out.permissions.map((p) => p.id)).toEqual(['tabs'])
    expect(out.hostPermissions.broad).toEqual(['<all_urls>'])
    expect(out.hostPermissions.specific).toEqual(['https://example.com/*'])
  })

  it('identifies an MV3 service worker background', () => {
    expect(analyzeManifest(mv3).background).toEqual({ type: 'service_worker', scripts: ['sw.js'] })
  })

  it('identifies an MV2 persistent background page', () => {
    const out = analyzeManifest({ manifest_version: 2, background: { scripts: ['bg.js'], persistent: true } })
    expect(out.background.type).toBe('persistent')
    expect(out.background.scripts).toEqual(['bg.js'])
  })

  it('identifies an MV2 event page', () => {
    const out = analyzeManifest({ manifest_version: 2, background: { scripts: ['bg.js'], persistent: false } })
    expect(out.background.type).toBe('event')
  })

  it('reports no background when there is none', () => {
    expect(analyzeManifest({ manifest_version: 3, name: 'x' }).background.type).toBe('none')
  })

  it('lists content scripts with their match patterns and run stage', () => {
    const cs = analyzeManifest(mv3).contentScripts
    expect(cs).toHaveLength(1)
    expect(cs[0].matches).toEqual(['https://mail.google.com/*'])
    expect(cs[0].js).toEqual(['inject.js'])
    expect(cs[0].runAt).toBe('document_idle')
  })

  it('finds unsafe-eval in an MV3 policy object', () => {
    const out = analyzeManifest(mv3)
    expect(out.csp.unsafeEval).toBe(true)
    expect(out.csp.value).toMatch(/unsafe-eval/)
  })

  it('finds unsafe-eval in an MV2 policy string', () => {
    const out = analyzeManifest({ manifest_version: 2, content_security_policy: "script-src 'self' 'unsafe-eval'" })
    expect(out.csp.unsafeEval).toBe(true)
  })

  it('spots a policy that allows script from a remote origin', () => {
    const out = analyzeManifest({ manifest_version: 2, content_security_policy: "script-src 'self' https://cdn.example.com" })
    expect(out.csp.remoteScript).toBe(true)
  })

  it('does not call a self-only policy a remote script policy', () => {
    const out = analyzeManifest({ manifest_version: 2, content_security_policy: "script-src 'self'; object-src 'self'" })
    expect(out.csp.remoteScript).toBe(false)
  })

  it('observes broad host access and names where it came from', () => {
    const out = analyzeManifest(mv3)
    const hostObs = out.observations.find((o) => /every website/i.test(o.title))
    expect(hostObs).toBeTruthy()
    expect(hostObs.source).toBe('host_permissions')
  })

  it('observes network interception from webRequest', () => {
    expect(analyzeManifest(mv3).observations.some((o) => /network/i.test(o.title))).toBe(true)
  })

  it('observes an update URL that is not the Chrome Web Store', () => {
    const out = analyzeManifest({ manifest_version: 3, update_url: 'https://updates.example.com/x.xml' })
    expect(out.observations.some((o) => o.source === 'update_url')).toBe(true)
  })

  it('makes no observation about the ordinary Web Store update URL', () => {
    expect(analyzeManifest(mv3).observations.some((o) => o.source === 'update_url')).toBe(false)
  })

  it('produces no observations for a manifest that only stores data', () => {
    const out = analyzeManifest({ manifest_version: 3, name: 'Quiet', version: '1', permissions: ['storage', 'alarms'] })
    expect(out.observations).toEqual([])
  })

  it('observes a content script that runs on every page', () => {
    const out = analyzeManifest({
      manifest_version: 3,
      content_scripts: [{ matches: ['<all_urls>'], js: ['everywhere.js'] }],
    })
    expect(out.observations.some((o) => o.source === 'content_scripts')).toBe(true)
  })

  it('observes an extension any website can message', () => {
    const out = analyzeManifest({
      manifest_version: 3,
      externally_connectable: { matches: ['*://*/*'] },
    })
    expect(out.observations.some((o) => o.source === 'externally_connectable')).toBe(true)
  })

  it('uses the message bundle for a localised name and description', () => {
    const out = analyzeManifest(
      { manifest_version: 3, name: '__MSG_extName__', description: '__MSG_extDesc__', default_locale: 'en' },
      { extName: { message: 'Shiny Extension' }, extDesc: { message: 'Does things' } },
    )
    expect(out.name).toBe('Shiny Extension')
    expect(out.description).toBe('Does things')
  })

  it('leaves the placeholder visible when no bundle is passed', () => {
    expect(analyzeManifest({ manifest_version: 3, name: '__MSG_extName__' }).name).toBe('__MSG_extName__')
  })

  it('explains the newer userScripts permission', () => {
    const out = analyzeManifest({ manifest_version: 3, permissions: ['userScripts'] })
    expect(out.permissions[0].known).toBe(true)
  })

  it('reports unparsable JSON as an error instead of throwing', () => {
    expect(analyzeManifest('{ not json').error).toMatch(/could not be read/i)
  })

  it('reports a JSON array as an error, because a manifest is an object', () => {
    expect(analyzeManifest('[1,2,3]').error).toMatch(/not a manifest/i)
  })

  it('survives a manifest whose permissions key is the wrong type', () => {
    const out = analyzeManifest({ manifest_version: 3, permissions: 'storage' })
    expect(out.error).toBe(null)
    expect(out.permissions).toEqual([])
  })
})

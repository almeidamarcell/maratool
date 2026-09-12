// Turns a parsed manifest.json into something a person can read. Pure: no DOM,
// no imports.

// One sentence per permission, phrased as a capability rather than an API
// name. "activeTab" means nothing; "read and change the page you are looking
// at, but only after you click the extension" is the whole point.
export var PERMISSIONS = {
  'accessibilityFeatures.modify': 'Change your accessibility settings, such as high contrast or the screen reader.',
  'accessibilityFeatures.read': 'Read which accessibility features you have turned on.',
  activeTab: 'Read and change the page you are currently looking at, but only after you click the extension.',
  alarms: 'Schedule code to run later, even when the extension is otherwise idle.',
  audio: 'See and change your audio input and output devices.',
  background: 'Keep running in the background and start with the browser.',
  bookmarks: 'Read, add, change and delete every bookmark you have.',
  browsingData: 'Delete your browsing history, cookies, cache and saved form data.',
  certificateProvider: 'Supply TLS client certificates to the browser.',
  clipboardRead: 'Read whatever you have copied to the clipboard.',
  clipboardWrite: 'Replace the contents of your clipboard.',
  contentSettings: 'Change per-site settings such as whether JavaScript, images or cookies are allowed.',
  contextMenus: 'Add its own items to the right-click menu.',
  cookies: 'Read and change cookies for the sites it has access to, which includes login sessions.',
  debugger: 'Attach the browser debugger to any page, which grants complete control over that page.',
  declarativeContent: 'Act on the contents of a page without being able to read it directly.',
  declarativeNetRequest: 'Block or rewrite network requests using rules the browser applies on its behalf.',
  declarativeNetRequestFeedback: 'See which of its blocking rules matched your requests.',
  declarativeNetRequestWithHostAccess: 'Rewrite requests on the sites it already has permission for.',
  desktopCapture: 'Record your screen, an application window or a tab.',
  documentScan: 'Use attached document scanners.',
  downloads: 'Start downloads and see everything you have downloaded.',
  'downloads.open': 'Open the files you have downloaded.',
  'downloads.shelf': 'Hide the download bar.',
  'downloads.ui': 'Change how the download interface appears.',
  'enterprise.deviceAttributes': 'Read managed device identifiers set by an administrator.',
  'enterprise.hardwarePlatform': 'Read the make and model of the machine.',
  'enterprise.networkingAttributes': 'Read the network configuration of a managed device.',
  'enterprise.platformKeys': 'Use certificates provisioned by an administrator.',
  favicon: 'Read the site icons of pages in your history.',
  fileBrowserHandler: 'Handle files you open from the file manager.',
  fileSystemProvider: 'Present its own storage as a drive in the file manager.',
  fontSettings: 'Read and change your browser font settings.',
  gcm: 'Receive push messages from its developer.',
  geolocation: 'Read your physical location without asking each time.',
  history: 'Read and delete your entire browsing history, including pages it has no site access to.',
  identity: 'Sign you in to its developer using your Google account.',
  'identity.email': 'Read the email address of the Google account signed into the browser.',
  idle: 'Tell when you have stopped using the machine.',
  loginState: 'See whether the session is a normal profile or a sign-in screen.',
  management: 'See, disable and uninstall your other extensions.',
  nativeMessaging: 'Exchange messages with a program installed on your computer, outside the browser sandbox.',
  notifications: 'Show desktop notifications.',
  offscreen: 'Run a hidden document to do work the service worker cannot.',
  pageCapture: 'Save any page you have open as a complete archive file.',
  platformKeys: 'Use client certificates stored on the device.',
  power: 'Stop your screen or system from sleeping.',
  printerProvider: 'Act as a printer.',
  printing: 'Send documents to your printers.',
  printingMetrics: 'Read your printing history.',
  privacy: 'Read and change privacy settings such as autofill, safe browsing and network prediction.',
  processes: 'See the browser processes running and how much they use.',
  proxy: 'Route all of your browser traffic through a server of its choosing.',
  readingList: 'Read and change your reading list.',
  runtime: 'Use basic extension messaging and lifecycle features.',
  scripting: 'Inject scripts and styles into the sites it has permission for.',
  search: 'Run searches through your default search engine.',
  sessions: 'Read and restore your recently closed tabs and windows.',
  sidePanel: 'Show its own panel beside the page.',
  systemLog: 'Read system logs on a managed device.',
  storage: 'Store its own settings and data in the browser.',
  'system.cpu': 'Read your processor make and model.',
  'system.display': 'Read your monitor layout and resolution.',
  'system.memory': 'Read how much memory the machine has.',
  'system.storage': 'Read your drives and how full they are.',
  tabCapture: 'Capture the video and audio of a tab.',
  tabGroups: 'Read and change your tab groups.',
  tabs: 'Read the URL, title and favicon of every open tab, in every window.',
  topSites: 'Read the list of sites you visit most.',
  tts: 'Use the speech synthesiser.',
  ttsEngine: 'Provide speech synthesis to the rest of the browser.',
  unlimitedStorage: 'Store an unlimited amount of data on your machine.',
  userScripts: 'Run scripts you or the extension supply on pages, with the extension deciding what code runs.',
  vpnProvider: 'Act as a VPN and carry all of your traffic.',
  wallpaper: 'Change the desktop wallpaper.',
  webAuthenticationProxy: 'Intercept and answer security key prompts.',
  webNavigation: 'See every page you navigate to, including the URL, as it happens.',
  webRequest: 'Watch every network request the browser makes on the sites it has access to.',
  webRequestAuthProvider: 'Answer HTTP authentication prompts on your behalf.',
  webRequestBlocking: 'Block or rewrite network requests before they are sent.',
}

// Permissions worth calling out on their own line, with the reason. Everything
// absent from this list is reported without comment, which is the point: a
// tool that flags storage as noteworthy teaches people to ignore it.
var NOTABLE = {
  debugger: 'The debugger API gives complete control of any page, including reading passwords typed into it.',
  nativeMessaging: 'This extension talks to a program installed outside the browser, which the browser cannot sandbox.',
  management: 'This extension can see, disable and uninstall your other extensions.',
  proxy: 'This extension can route all of your browsing through a server it chooses.',
  vpnProvider: 'This extension can carry all of your network traffic.',
  cookies: 'This extension can read cookies, which includes the sessions that keep you logged in.',
  history: 'This extension can read your whole browsing history, not just the sites it has access to.',
  clipboardRead: 'This extension can read anything you copy, including passwords copied out of a manager.',
  desktopCapture: 'This extension can record your screen.',
  tabCapture: 'This extension can record the contents of a tab.',
  pageCapture: 'This extension can save complete copies of the pages you have open.',
  topSites: 'This extension can read the list of sites you visit most.',
  bookmarks: 'This extension can read and change every bookmark you have.',
  privacy: 'This extension can change privacy settings, including safe browsing.',
  webRequest: 'This extension can watch the network requests made by the sites it has access to.',
  webRequestBlocking: 'This extension can block or rewrite network requests before they leave the browser.',
  declarativeNetRequest: 'This extension can block or rewrite network requests through browser-applied rules.',
}

// Extensions localise their own name and description, so manifest.json often
// holds `__MSG_extName__` rather than a name. Showing the placeholder means
// the header card reads `__MSG_extName__` on a large share of store
// extensions, which looks like a parse failure.
var MSG_PLACEHOLDER = /^__MSG_(.+)__$/

export function resolveMessage(value, messages) {
  if (typeof value !== 'string') return value
  var match = value.match(MSG_PLACEHOLDER)
  if (!match || !messages) return value
  var wanted = match[1].toLowerCase()
  var keys = Object.keys(messages)
  for (var i = 0; i < keys.length; i++) {
    // Chrome treats message names case-insensitively.
    if (keys[i].toLowerCase() !== wanted) continue
    var entry = messages[keys[i]]
    if (entry && typeof entry.message === 'string') return entry.message
  }
  return value
}

var BROAD_HOSTS = /^(<all_urls>|\*:\/\/\*\/\*?|https?:\/\/\*\/\*?|file:\/\/\*)$/

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function isHostPattern(value) {
  return typeof value === 'string' && (value === '<all_urls>' || value.indexOf('://') !== -1)
}

export function explainPermission(id) {
  if (isHostPattern(id)) {
    return { id: id, explanation: 'Access to ' + id, known: true, isHost: true }
  }
  var known = Object.prototype.hasOwnProperty.call(PERMISSIONS, id)
  return {
    id: id,
    explanation: known
      ? PERMISSIONS[id]
      : 'This is not a permission this tool recognises. It may be new, or specific to a fork of Chrome.',
    known: known,
    isHost: false,
  }
}

export function classifyHosts(patterns) {
  var broad = []
  var specific = []
  asArray(patterns).forEach(function (pattern) {
    if (typeof pattern !== 'string') return
    if (BROAD_HOSTS.test(pattern)) broad.push(pattern)
    else specific.push(pattern)
  })
  return { broad: broad, specific: specific }
}

function readBackground(manifest) {
  var bg = manifest.background
  if (!bg || typeof bg !== 'object') return { type: 'none', scripts: [] }
  if (bg.service_worker) return { type: 'service_worker', scripts: [bg.service_worker] }
  var scripts = asArray(bg.scripts)
  if (bg.page) scripts = scripts.concat([bg.page])
  if (!scripts.length) return { type: 'none', scripts: [] }
  return { type: bg.persistent === false ? 'event' : 'persistent', scripts: scripts }
}

function readCsp(manifest) {
  var raw = manifest.content_security_policy
  var value = ''
  if (typeof raw === 'string') value = raw
  else if (raw && typeof raw === 'object') {
    value = [raw.extension_pages, raw.sandbox].filter(Boolean).join(' | ')
  }
  return {
    value: value,
    unsafeEval: /'unsafe-eval'/.test(value),
    unsafeInline: /'unsafe-inline'/.test(value),
    // A script-src naming an http(s) origin lets code arrive from the network
    // after review, which is the mechanism behind most extension takeovers.
    remoteScript: /script-src[^;]*https?:\/\//.test(value),
  }
}

function readContentScripts(manifest) {
  return asArray(manifest.content_scripts).map(function (cs) {
    return {
      matches: asArray(cs && cs.matches),
      js: asArray(cs && cs.js),
      css: asArray(cs && cs.css),
      runAt: (cs && cs.run_at) || 'document_idle',
      allFrames: !!(cs && cs.all_frames),
    }
  })
}

function observe(report, manifest) {
  var out = []
  var seen = {}

  function add(title, detail, source) {
    if (seen[title]) return
    seen[title] = true
    out.push({ title: title, detail: detail, source: source })
  }

  if (report.hostPermissions.broad.length) {
    add(
      'Can read and change every website you visit',
      'The pattern ' + report.hostPermissions.broad.join(', ') +
        ' covers the whole web, so page content on any site is readable and modifiable.',
      report.manifestVersion === 3 ? 'host_permissions' : 'permissions',
    )
  }

  report.permissions.forEach(function (p) {
    if (NOTABLE[p.id]) add(NOTABLE[p.id], p.explanation, 'permissions')
  })

  report.contentScripts.forEach(function (cs) {
    var broad = classifyHosts(cs.matches).broad
    if (broad.length) {
      add(
        'Injects a script into every page you open',
        'A content script matching ' + broad.join(', ') + ' runs on every site, without you clicking anything.',
        'content_scripts',
      )
    }
  })

  if (report.csp.unsafeEval) {
    add(
      "Allows 'unsafe-eval'",
      'The extension can build and run code from strings at runtime, so what it executes is not fully visible in its source.',
      'content_security_policy',
    )
  }
  if (report.csp.remoteScript) {
    add(
      'Allows script loaded from a remote origin',
      'Code can arrive from the network after the extension was reviewed, so the published source is not necessarily what runs.',
      'content_security_policy',
    )
  }

  var connectable = manifest.externally_connectable
  if (connectable && classifyHosts(asArray(connectable.matches)).broad.length) {
    add(
      'Any website can send it messages',
      'externally_connectable matches every site, so any page can talk to this extension.',
      'externally_connectable',
    )
  }

  if (report.updateUrl && report.updateUrl.indexOf('clients2.google.com') === -1) {
    add(
      'Updates come from outside the Chrome Web Store',
      'Updates are fetched from ' + report.updateUrl + ', so new versions are not subject to store review.',
      'update_url',
    )
  }

  return out
}

export function analyzeManifest(json, messages) {
  var manifest = json
  if (typeof json === 'string') {
    try {
      manifest = JSON.parse(json)
    } catch (e) {
      return { error: "This extension's manifest.json could not be read as JSON." }
    }
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { error: 'This file is not a manifest: the top level is not a JSON object.' }
  }

  var declared = asArray(manifest.permissions)
  var hostsFromPermissions = declared.filter(isHostPattern)
  var plainPermissions = declared.filter(function (p) {
    return typeof p === 'string' && !isHostPattern(p)
  })

  var report = {
    error: null,
    name: typeof manifest.name === 'string' ? resolveMessage(manifest.name, messages) : '',
    version: typeof manifest.version === 'string' ? manifest.version : '',
    description: typeof manifest.description === 'string' ? resolveMessage(manifest.description, messages) : '',
    manifestVersion: Number(manifest.manifest_version) || null,
    defaultLocale: manifest.default_locale || '',
    homepageUrl: manifest.homepage_url || '',
    updateUrl: typeof manifest.update_url === 'string' ? manifest.update_url : '',
    hasKey: !!manifest.key,
    permissions: plainPermissions.map(explainPermission),
    optionalPermissions: asArray(manifest.optional_permissions)
      .filter(function (p) { return typeof p === 'string' })
      .map(explainPermission),
    hostPermissions: classifyHosts(hostsFromPermissions.concat(asArray(manifest.host_permissions))),
    optionalHostPermissions: classifyHosts(asArray(manifest.optional_host_permissions)),
    contentScripts: readContentScripts(manifest),
    background: readBackground(manifest),
    csp: readCsp(manifest),
    webAccessibleResources: asArray(manifest.web_accessible_resources),
    externallyConnectable: manifest.externally_connectable
      ? asArray(manifest.externally_connectable.matches)
      : [],
    observations: [],
  }

  report.observations = observe(report, manifest)
  return report
}

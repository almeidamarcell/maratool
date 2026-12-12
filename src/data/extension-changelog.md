# Changelog

## 0.29.0 — 2026-12-12

Block selected social sites from Settings or the toolbar. A blocked page shows a
Back to work screen with an option to unblock the site and return to the same URL.

## 0.28.0 — 2026-11-29

Choose a light or dark theme for each site, or restore its original appearance.
Full-page screenshots now support pages that scroll inside a panel. Live video
calls no longer show playback speed controls.

## 0.27.0 — 2026-09-30

Open Picture-in-Picture from the YouTube player or the extension toolbar.

## 0.26.1 — 2026-09-24

Fixed duplicate speed controls after hovering over a YouTube video preview.

## 0.26.0 — 2026-09-23

The welcome page and toolbar now explain how to grant site access for video
speed controls. Permission changes apply to players in embedded frames too.

## 0.25.0 — 2026-09-22

Edit a capture, annotate a pasted image, take a timed screenshot, capture a
window or screen, or extract text from a selected region.

## 0.24.3 — 2026-09-19

Fixes two sets of speed controls appearing on one video.

Reloading or updating the extension does not stop the content script already in
the page. Its world keeps running - it just cannot reach the extension any more -
so it keeps its observers, keeps repositioning its controls, and puts its overlay
back whenever anything removes it. Meanwhile the pointer that would have
identified it as ours died with that world, so the next context found nothing to
take over and built a second set of controls beside the first. One of the two was
dead: it answered clicks with nothing, and sat wherever it had last been placed
rather than on the player.

Sweeping the leftover overlay was not enough, because the old context put it
straight back. The page is the one thing both worlds share, so it is where they
now settle it: an arriving context announces itself on the page, and any older
one still running hears that and takes everything it added back off - its
overlay, its observers and its listeners - without touching playback, since the
new context is about to drive the same players. Anything still there afterwards
belongs to a world that no longer runs and is removed outright.

The page ruler had the same defect and now replaces the overlay a previous
context left rather than drawing over it.

Neither could have been caught before: every test looked for the overlay with
`querySelector`, which returns the first one and is blind to a second by
construction.

## 0.24.2 — 2026-09-16

Fixes the test that broke when typography landed, and makes CI run the suites
it was silently skipping.

The video speed suite pressed `.presets button:nth-child(4)`. Three sections now
share that class - video speed, the font stacks and the scraper's suggestions -
so the locator matched two buttons and the suite failed on every push since. It
now asks for the preset by the rate it offers, which also survives the preset
list being reordered; a position under a shared class names whatever happens to
sit there today.

CI listed four of the eighteen end-to-end suites by hand, so the six features
that landed today never ran one on a runner. It now reads the suites from
package.json, so a new feature's suite runs by existing rather than by someone
remembering to add it, runs all of them before failing so one report names every
broken suite, and refuses to pass on an empty list - a suite that never ran
reports the same green as a suite that passed.

The suites now run under a virtual display, because the Picture-in-Picture suite
launches a headed browser - PiP needs a real compositor - and a Linux runner has
no screen of its own.

No extension code changed.

## 0.24.1 — 2026-09-16

Fixes the popup's order, and says where the roadmap actually stands.

Six features landed in a row, and three of them had each inserted their control
directly beneath the capture buttons. Merged together that put the typography
panel and two buttons between the capture block and the line explaining it. The
capture cluster owns its hint again, the ruler and Site Stack share a "This page"
group, and typography sits beside the design panel it belongs with.

The status lines were also still describing a build from several features ago:
the README promised the redirect tracer as the next feature, and the architecture
note listed six implemented features. Both now say what is true - everything
through feature 14 ships, the X theme was removed rather than built, feature 15
is an idea, and the commercial gate is untouched.

## 0.24.0 — 2026-09-16

A design panel: pick an element, get it described in words, and edit it.

The description is assembled from what was rendered - size, the palette ordered
by how much each colour is used, the type, the spacing, the text - and says what
it could not see: one state of one screen size, not the component's behaviour. A
description that reads like a specification invites being used as one.

Edits are reversible by recording what they replaced, so undo restores the old
value rather than reconstructing one. An edit is only ever undone onto the
element it was applied to: a live page can re-render and hand back a different
element matching the same description, and writing an old value onto that one is
worse than refusing, so the panel says the element is gone instead. A removed
element is detached rather than destroyed, so undo has something to put back.

Nothing outlasts the tab. Edits live in the page and nowhere else, and a reload
is always the way out - which is what makes editing somebody else's page safe to
offer at all.

Colour normalisation keeps alpha rather than flattening it: a colour declared at
60% is a different decision from the same hue at full strength.
## 0.23.0 — 2026-09-16

Export an element: pick anything on a page and take it away as HTML and CSS, with
only the rules that actually match it.

Two kinds of thing never come across. Anything that could run - scripts, `on*`
handlers, `javascript:` links, `srcdoc`, which is a document hidden in an
attribute - because an export that runs code is one nobody can open safely. And
anything anybody typed, for any field: the placeholder and the label stay so the
shape of a form survives, the value does not, and the form no longer submits
anywhere. A password is obvious; a name, an address or a search someone ran are
not obviously harmless either, and exports get shared.

Addresses are resolved against the page they came from, since a relative one is
meaningless the moment the export leaves. Anything that could not be read - a
stylesheet from another origin, a link that was not an address - is listed rather
than silently dropped.

And every export carries the same note: a snapshot of how something looked, not
the site's source code. Letting anyone believe otherwise sets an expectation
nothing can meet.

Sending an export to CodePen is the one action in Maraplugin that sends anything
off the machine. It asks first, it is a form the person submits, and nothing is
published.
## 0.22.0 — 2026-09-16

Extract a table from a page: name the element one row is, name your columns, and
export as CSV, JSON or a real `.xlsx` workbook.

Real meaning a zip of XML parts, written here, rather than an HTML table with a
spreadsheet extension - which Excel opens with a warning and other tools do not
open at all. The CRC-32 is checked against the value the standard publishes, and
the system `unzip` validates the archive and reads the parts back, because a
writer nobody else can read is not a writer.

Every cell is written as text. A spreadsheet reads a leading `=`, `+`, `-` or `@`
as a formula, so a value scraped off a web page would run when the file is
opened; the CSV guards it with an apostrophe and the workbook declares every cell
as an inline string, which does not depend on the reader's own heuristics. This
is the oldest hole in this kind of tool.

A cell that was looked for and not found stays distinguishable from one that was
empty, and a column that found nothing anywhere is named as a wrong selector
rather than left to be discovered in the file. A selector matching the whole page
is refused with a reason instead of producing thousands of meaningless rows.
## 0.21.0 — 2026-09-16

Typography: swap the typeface on the page you are on and scale it. A reload puts
the page's own back, which is what makes trying one out safe.

It scales from the size the page actually renders body text at. The first version
set `html { font-size: 120% }`, which does nothing whatsoever when a page sets an
absolute size on `body` - common enough that the browser run caught it on its
first fixture, with a paragraph that had not moved at all. Only a base size is
set, so the page's own hierarchy survives: a 32px heading over 16px text became
38.4 over 19.2 rather than both becoming one size.

Icon fonts keep their own family, because replacing it turns a row of icons into
a row of boxes. And the reading says what a page *asks for* rather than naming a
font: a stack is a request, the browser picks from it per glyph, and CSS does not
report which one drew anything. Saying otherwise is what makes a font tool
untrustworthy.

A family typed in is checked before it reaches a stylesheet - names, commas and
quotes only - since a font name is not a place to accept arbitrary CSS.
## 0.20.0 — 2026-09-15

Site Stack: what a page is built with, with the evidence for each answer.

Every entry says what was actually seen - `window.jQuery exists`, `the page says
"WordPress 6.4.2"`, `it loads cdn.shopify.com/s/files/app.js` - because an answer
nobody can check is an answer nobody should trust. A version appears only where
the page wrote one down; nothing is inferred from a bundle's shape, since a tool
that invents versions leaves you unable to tell which of its answers are invented.
A page that states nothing produces nothing rather than a guess.

Two defects found by its own tests. The version patterns required a space before
the number, so a generator of exactly "WordPress" - which is common - matched
nothing. And the probe first ran as an isolated content script, which has its own
`window`: a global the page set was simply not there, so it found the meta tag
and the attributes and none of the globals, and looked like it was working. It
now runs in the page's own world, with the probed lists passed as arguments.
## 0.19.0 — 2026-09-15

A page ruler. Hover for the box model, click to lock an element and hover another
for the gap between them, drag on empty space for a free rectangle, Escape to put
it away.

It reports what the browser computes rather than what the CSS says: a card
declared 200px wide with 10px padding and a 4px border reads as a 228 × 128
border box. A transformed element reports its bounding box and its layout size
together and names which is which, because a rotated element is the same width
and a larger box and passing one off as the other is how a measurement lies. A
gap is only reported along an axis where the two elements actually face each
other; two corner to corner get nothing rather than an invented diagonal.

It needs no site access. The script is injected by file into the tab the toolbar
was used on, which is also what lets it import the tested geometry instead of
carrying a second copy of it.

This is the piece the scraper, element export, fonts and the design tweaker all
build on, which is why it comes first.

## 0.18.0 — 2026-09-15

Two things Google took away, added back. A Maps link beside the search tabs,
pointing at the same search on whichever Google domain you are already using. And
a View image button on Google Images, linking to the image itself.

They ship as one feature because they are one grant and one page script: the same
Google domains, asked for once, with an independent switch each. superlevels
ships two content scripts, each with its own hardcoded list of nineteen domains,
both always on.

Neither is anchored to a Google class name. `gmaps.js` alone uses ten of them and
copies Google's own classes onto the elements it adds, so its buttons inherit
styles it does not control. Ours finds the tab row by what its links point at -
the search vertical is in the address - and adds nothing when it cannot find it,
rather than guessing a place to put a button.

View image is the bigger difference. superlevels reads Google's internal page
data at fixed array indices after serialising the whole document to a string;
when those indices move, nothing reports it and it quietly falls back to the
thumbnail and hands that over as the full image. Ours prefers the page's own
`imgurl` parameter and otherwise takes the largest rendered image that is not
served from a Google thumbnail host. Where there is no original on the page, no
button appears rather than a button that lies.

No live Google page has been exercised; the fixtures are ours, and that is a
release gate.

## 0.17.0 — 2026-09-15

Removed the X theme. It shipped in 0.14.0 and is gone: the page script, the
palette, the settings and the access to x.com and twitter.com it asked for. An
install that had granted that access keeps nothing; there is no longer anything
registered to use it, and the permission can be revoked from the browser.

THIRD_PARTY_NOTICES keeps the review of the superlevels implementation. The
licence finding there - juanbuis/x-dim-mode has no licence file, so its MIT label
does not cover that portion - is why that code could never have been adopted, and
that stays true whether or not we ship a theme of our own.

## 0.16.0 — 2026-09-15

Save a video the page hands over as a file. The toolbar lists what it found,
named from the page title, and offers to save it; the browser fetches it with
its own cookies, so a page that only serves a signed-in visitor still works and
no site access is needed. `downloads` is optional and asked for at the first
save.

It saves files, and only files. A player that assembles the video in the page,
a playlist of segments, and anything a provider has protected are each reported
with the reason rather than a button that would fail. Nothing here works around
a protection measure, reassembles a stream, or extracts from a player that does
not offer a file, and it will not.

## 0.15.0 — 2026-09-15

Picture-in-Picture: pop the player on screen into a floating window from the
toolbar, and put it back.

It chooses the largest *rendered* player, preferring one you can see over one
merely playing. superlevels ranks by `videoWidth * videoHeight` - the resolution
of the file - so a 4K advertisement preloading into a one-pixel element outranks
the player filling the screen. It also looks only at `querySelectorAll("video")`,
missing open shadow roots; feature-detects nothing, so a browser without the API,
a page that set `disablePictureInPicture` and a player still loading all fail the
same way; does not await the exit before reporting it; and takes a tab id from an
unvalidated message, letting any page pop a video out of any tab.

One thing this verified that the architecture review had left open: whether the
user activation `requestPictureInPicture` requires survives the trip from a click
inside the toolbar popup, through the background, to the page. It does, with two
`executeScript` hops in between.

A defect found by its own tests: the flag tracking an open floating window was a
bare boolean, so any tab loading anywhere cleared it - and the toolbar popup is
itself a navigation. It now records which tab the window belongs to.

## 0.14.0 — 2026-09-15

A dim theme for X in a hue you choose: dim, slate, jade, plum, dusk, ember, or a
custom one, on top of X's own dark themes.

It matches the colours X paints rather than its class names. superlevels lists
generated hashes — `.r-kemksi`, `.r-1niwhzg`, `.r-g2wdr4` and a dozen more — which
are build output and change whenever X ships. What a surface is painted does not,
so this survives a redesign; and anything painted a colour it does not recognise,
including X's brand blue, is left exactly as it was.

It also had to be written from nothing. superlevels credits juanbuis/x-dim-mode,
which still has no licence file and reports its licence as null, so its MIT label
does not cover that portion and there is no grant to rely on. The palette scale
and the matching here are ours.

Two things in that file were left out on their own merits: it writes a key into
X's own localStorage, which is the site's storage rather than the extension's,
and it applies only when the operating system is in dark mode, silently doing
nothing for someone who asked for a dim theme on a light desktop.

No live X session has been exercised — the runs use a fixture painting X's
colours, and a real session is a release gate.

## 0.13.0 — 2026-09-15

Cookie dialogs can now be answered for you, by refusing. It looks for Reject,
then for a button that keeps only what the site needs, and presses that.

It never presses Accept. Where the only button offered consents, the dialog is
hidden and the site is given no answer at all — the same position it is in if the
banner is ignored. The superlevels version this was asked to improve on does the
opposite: 27 of its 65 click selectors press Accept, Allow or Agree, and its one
refusal sits after the accept selector for the same vendor in a list that returns
on the first match, so it is never reached. It consents to tracking on every
site, silently, on behalf of someone who installed it to make banners go away.

It is also written from nothing. Its upstream, I-Still-Dont-Care-About-Cookies,
is GPL-3.0, and superlevels' MIT label does not clear that portion; deriving from
it here would require releasing Maraplugin under GPL-3.0. What we have is a
classifier over the words on a button, in six languages, and a list of our own.

The ordering in that classifier is the meaning, and the tests pin it: "Continuar
sem aceitar" is a refusal that contains the word for consent, and "Accept and
continue without ads" is consent that contains the phrase for refusing. Reading
either the wrong way is the one mistake this cannot make, because a button read
as a refusal is a button it presses.

Off until switched on for a site, and a dialog that is not about cookies is left
entirely alone.

## 0.12.1 — 2026-09-15

Dark mode could not be switched on for any site at all, and the speed controls
could only be pinned everywhere rather than per site.

Both asked for their per-site access as `*://host/*`. That is a valid match
pattern, but `permissions.request` compares against `optional_host_permissions`
literally and refuses anything not written the same way: "Only permissions
specified in the manifest may be requested." The manifest declares the http and
https wildcards separately, so the request has to as well. It does now.

This was checked before shipping and the check was wrong. It ran from the service
worker, where the user-gesture check fails first and hides the manifest error
behind it, and that early exit was read as the pattern being accepted. Run from
an extension page, the real error is what comes back.

Also: switching a site on while looking at it appeared to do nothing. A content
script registration only takes effect on the next navigation, so the page in
front of you kept its old appearance until reloaded. Both features now put the
script into pages that should have it straight away. A page reached that way has
already painted once, so a reload is still what gives the flash-free result.

## 0.12.0 — 2026-09-15

Switch JavaScript off for a site you choose, from the toolbar. The page reloads
so it takes effect.

The part worth explaining is switching it back on. Chrome's `contentSettings`
has no way to remove a single rule: `clear()` removes every rule the extension
ever set. superlevels therefore restores by writing `allow` for that site, and
measured in Chromium 153 that leaves it permanently allowed while every other
site follows the person's own default - so someone whose browser default is to
block JavaScript quietly ends up with one exception they never asked for. This
keeps a ledger of the sites it switched off, clears everything, and puts the
rest back.

What the browser reports is read back and shown beside what was asked for, so a
setting held by an enterprise policy or another extension is visible rather than
papered over. The write is awaited before the reload, and the tab reloaded is the
one that was acted on rather than whichever is selected by then.

Firefox has no per-site JavaScript setting for an extension to change, so both
surfaces say the feature is unavailable there instead of offering a switch that
does nothing. The CSP-based blocker the architecture review sketched was not
built: it stops scripts but does not reproduce JavaScript-disabled semantics,
and shipping it under the same switch would claim an equivalence that does not
hold.

One defect found by its own tests: the API is gated behind the permission, so
reading its absence as "this browser has no such setting" told every Chromium
user the feature did not exist until they granted a permission they were never
offered.

## 0.11.0 — 2026-09-15

On Instagram the speed control now sits in the top right. Instagram lays the
author's avatar, name and post menu across the top left of every video, and the
control was sitting squarely on top of them.

Every control also gets a `⠿` grip: drag it and they all move, anywhere inside
their player. That is for the page you are on. A reload puts them back in the
corner, and nothing about where you dragged them is stored - which is also why a
drag cannot take a control past the edge of its player, since there would be no
way back except a reload.

Which corner a site gets is decided outside the page, because the agent is
serialized into the tab and cannot call a module at runtime. Where it is then
drawn is arithmetic in the page, and is measured in real pixels rather than
mirrored into a unit test that would test a copy of it.

## 0.9.0 — 2026-09-15

The speed controls are now on for every site by default, instead of being
switched on one site at a time. Switching a site off is the deliberate act, and
it is done from the toolbar.

A browser only hands over site access during a real click, so this cannot be
granted at installation without declaring it in the manifest, which would put
"read and change all your data on all websites" on the install screen for
everyone. It is asked for once instead, from a single button in the toolbar.
Until that is granted the feature is on and unable to act, and both the toolbar
and Settings say exactly that rather than reading as on while nothing happens.

Two things the change broke and the tests caught. Switching a site off kept that
site's access forever, because the guard that hands it back was written as "and
the default is off" and the default is no longer off. And "forget every site"
removed the every-site access, which under the new default turned the whole
feature off under the name of a reset; it now clears the exceptions and leaves
the default alone.

## 0.8.0 — 2026-09-15

The speed controls can now sit on a video from the moment a page loads, instead
of appearing only after Maraplugin has been opened on that page.

Two things stood between them and that. Nothing ran on a page until the toolbar
or a shortcut granted `activeTab`, and that grant ended at the next navigation;
and even once running, the controls were only drawn after a speed had actually
been set, so a player at normal speed showed nothing. Pin a site and both go: the
page script is registered for that site, and it installs in a new watch mode that
draws the controls at whatever speed the page is already playing at.

Pinning a site is what asks for access to that site, and unpinning hands it back.
Until something is pinned, nothing runs anywhere. Showing the controls applies no
speed: a remembered speed is still offered rather than imposed, because a page
nobody has asked anything of should not start playing faster on arrival. Restore
on a pinned site now returns every player to normal and leaves the controls in
place, rather than removing them until the next reload.

## 0.7.0 — 2026-09-14

Dark mode. It inverts what is on screen rather than applying a designed theme,
and says so; media is inverted back so photographs still look like photographs.

It is off everywhere until you turn it on for a site, and a fresh install ships
no content script and no site access at all. Turning it on for one site asks for
access to that site and registers the page script for it; turning it off hands
the access back and unregisters. superlevels instead matches `<all_urls>` at
document_start for the lifetime of the install. Because the registration is
itself the decision, there is nothing to look up before the first paint and no
flash of the light page.

Four things in its stylesheet were left out deliberately. It replaces the page's
own background with flat white, inverts `picture` and `img` together so every
responsive image renders as a negative, cancels the inversion on frames so
embeds glare white inside a dark page, and forces `inherit` on every input,
textarea and select, flattening form styling site-wide.

One correction worth recording. This was first built around a fixed sheet with a
`backdrop-filter`, on the belief that a root filter captures fixed positioning
the way a root transform does. Measured in both engines, it does not - a filter
on the root propagates to the canvas - and the sheet inverted nothing whatsoever
in Firefox 155. The belief was wrong, the alternative was worse, and the sheet
was discarded before it shipped.

## 0.6.0 — 2026-09-14

A redirect tracer: every hop a navigation took to reach the page you are on,
with the status each server answered with, and a button that copies the chain.

It is off until you switch it on, and it holds no permission until then. The
Superlevels implementation the brief pointed at keeps its chains in a service
worker variable, which Chromium discards after about thirty seconds idle, so by
the time anyone opens the toolbar the answer is usually gone and the popup shows
a fabricated `200` with no redirects instead. Ours persists each chain for the
browser session, keys it by request id so two navigations racing in one tab
cannot mix, records failures as failures, credits an HSTS upgrade to the browser
rather than to a server, and joins a page that forwards itself to the chain that
reached it. A page nobody was watching is reported as not recorded — never as a
page that happened to arrive directly.
## 0.5.0 — 2026-09-13

Tab Cleaner's idle time is now a number and a unit: minutes, hours or days, from
one minute to a year, instead of a fixed list that stopped at eight hours.
Anything that is not a whole duration inside that range is refused rather than
coerced, so a zero or a fraction cannot quietly become a shorter wait than the
one that was typed. Once the setting reaches a day, Settings adds a note: the clock only runs while
the browser is open, so days only work if the browser stays running for days,
and hours are the better choice otherwise.

## 0.4.2 — 2026-09-13

Fixes from reviewing our code against the Superlevels implementation the brief
pointed at.

A transform, filter or containment on an ancestor makes that ancestor the
containing block for fixed positioning. Both overlays are built from fixed
positioning, so on a page with `transform: translateZ(0)` on its root - a common
performance hack - the speed controls and the capture overlay were laid out
against the document instead of the viewport, off by exactly the scroll offset.
Both now measure their own host and cancel the shift, and the speed controls
also watch the root element for a theme switch that adds one with no scroll to
react to.

A playing video that renders nothing, such as an ad preloader, could speak for
the page in the popup's readout. Being on screen now outranks being in motion.

## 0.4.1 — 2026-09-13

Tab Cleaner measured idle time from when a tab was selected rather than from
when it stopped being selected, so a tab read for an hour became eligible the
moment the user switched away from it. A selected tab's clock now stays still
while it is selected. The closed list shows each site's address beside the
title.

## 0.4.0 — 2026-09-13

Tab Cleaner: closes tabs you have not touched for a configurable while, and keeps
a list so you can bring any of them back. Off until you switch it on, and
switching it on is what asks Chrome for the `tabs` and `alarms` permissions; a
fresh install holds neither. It never closes the tab you are on in any window, a
pinned tab, one playing sound, the only tab in its window, a snoozed tab, a tab
on a site you excluded, or a tab Maraplugin is capturing. Every close is
journalled first, re-checked against the live tab immediately before it happens,
and confirmed with the browser afterwards, so an interrupted or refused close is
recorded as unconfirmed rather than reported as done.

## 0.3.0 — 2026-09-13

Speed controls now sit on the video itself: a translucent `−  1.5×  +` at the
top left of every player-sized video, brightening on hover, following the player
through scrolling and fullscreen, and returning to normal speed when the rate in
the middle is clicked. Clicks never reach the player underneath, and videos too
small to be players are left alone. The popup and Settings show which build is
installed.

## Unreleased

Development only, no change to the extension: `npm run dogfood:publish` writes
the production build to a fixed path that survives this repository moving, so
testing a new build is one click on chrome://extensions instead of a reload by
hand. It also signs that build as a CRX and serves it over loopback for an
automatic channel, which Chrome accepts only on an enterprise-managed machine.
See docs/DOGFOOD.md.

## 0.2.0 — 2026-09-12

Video speed control: playback speed for every media element on the page you
invoke it on, including same-origin frames and open shadow roots. Presets, a
configurable step and ceiling, per-site memory, `Alt+Shift+S`, on-page `S`/`D`/
`R`/`V` shortcuts, a draggable badge and a bounded response to players that
reset their own rate. No new permissions: still `activeTab`, `scripting` and
`storage`, and nothing runs on a page you did not ask for.

A cross-origin embedded player is not reached by `activeTab` alone, in Chromium
or Firefox. The popup reports how many frames it could not reach.

## 0.1.1 — 2026-09-12

Removed the full-page capture limits on megapixels, image length, tile count
and elapsed time; full-resolution PNG export from compressed tiles; fixed
editor-focus cancellation and capture-overlay leakage.

## 0.1.0 — 2026-09-12

Initial independent Maraplugin screenshot preview: Chromium/Firefox MV3 builds,
visible/region/full-page capture, crop/reset editor, local recovery, PNG/JPEG
export, minimal permissions, source restoration and browser integration tests.

The remaining product roadmap and paid licensing are not implemented yet.

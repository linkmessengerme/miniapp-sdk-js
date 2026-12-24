# Changelog

## Unreleased

- `location_v1`: `getLocation()` returns roughly where the user is, rounded by
  Link to about a kilometre, after the user allowed it in Link's own dialog.
  Returns `{ outcome: 'located', latitude, longitude, accuracy }`,
  `{ outcome: 'denied' }` or `{ outcome: 'unavailable' }`. Requires a user
  gesture, one request at a time; otherwise `USER_GESTURE_REQUIRED`,
  `LOCATION_IN_PROGRESS` or `LOCATION_NOT_SUPPORTED`. The browser adapter
  forwards `location` when the host advertises `location_v1`.

## 0.7.1 — 2026-12-21

Documentation only; the code is the same as in 0.7.0.

- `downloadFile()` works with any `https:` address. There is no list of
  download addresses in Console: Link asks "Download {fileName} from {host}?"
  for every file and downloads it without the page's cookies. 0.7.0 described
  such a list; it was dropped before any client shipped `download_v1`.
- Host contract: `download_v1` is advertised when READY carries
  `web.download_file = true`; redirects must stay on `https:`.

## 0.7.0 — 2026-12-21

0.6.1 was not published to npm; its documentation and metadata changes ship
in 0.7.0.

- `open_link_v1`: `openLink(url)` asks "Open {host} outside Link?" and opens
  the address in the browser; Link's own links open inside Link without a
  question. Returns `{ outcome: 'opened' | 'cancelled' }`.
- `download_v1`: `downloadFile({ url, fileName })` asks "Download {fileName}?",
  then Link downloads the file without the page's cookies and saves it.
  Returns `{ outcome: 'started' | 'cancelled' }`. The origin must be in the
  app's download addresses in Console; installers, scripts and Office files
  with macros are refused.
- Both need a user gesture and allow one question at a time per method:
  `USER_GESTURE_REQUIRED`, `OPEN_LINK_IN_PROGRESS`, `DOWNLOAD_IN_PROGRESS`.
  Without the capability they reject with `OPEN_LINK_NOT_SUPPORTED` /
  `DOWNLOAD_NOT_SUPPORTED` and send nothing; invalid arguments fail with
  `INVALID_URL` / `INVALID_DOWNLOAD_REQUEST` before anything is sent.
- The browser adapter forwards `open_link` and `download_file` when the host
  advertises the capability.
- Host contract: a new window (`target="_blank"`, `window.open()`) to an
  address outside the app is handled like a navigation there: Link's question
  and the browser. Downloads the WebView starts by itself (`attachment`
  responses, `<a download>`, `blob:` and `data:` addresses) are cancelled; files
  reach the user only through `download_file`. See `docs/host-bridge.md`.

## 0.6.1 — 2026-12-15

Documentation and package metadata only; no API or behavior change.

- Docs: feature headings say the version that shipped them instead of
  "unreleased" (Back 0.2.0, header insets 0.4.0, header and device 0.5.0,
  sharing 0.6.0).
- Docs describe only this package: notes about other packages and their
  extensions are removed.
- Docs, typings and tests use English menu labels.
- `engines.node` is now `>=20` (the package is used in browsers; Node.js matters
  only for tests, the preview and the server example). Development still uses
  Node.js 24 from `.nvmrc`.
- Docs: on computers, the standard `element.requestFullscreen()` puts a Mini App
  on the whole screen with the Link window, keeping the ⋯ | ⌄ capsule, which
  hides after 3 seconds without mouse movement. No API change. Host rules are in
  `docs/host-bridge.md`, «Whole screen on computers».

## 0.6.0 — 2026-11-25

- `share_v1`: `share({ start, text })` opens Link's chat picker with a link to
  the same app, `https://linkm.me/miniapps/<slug>?start=<start>`, and an
  editable text. Returns `{ outcome: 'shared' | 'cancelled' }` and nothing
  about the recipients. Requires a user gesture, one picker at a time, and the
  app's sharing setting in Console; otherwise `USER_GESTURE_REQUIRED`,
  `SHARE_IN_PROGRESS` or `SHARE_NOT_SUPPORTED`. Invalid options fail with
  `INVALID_SHARE_REQUEST` before anything is sent. The browser adapter forwards
  `share` when the host advertises `share_v1`.

## 0.5.1 — 2026-11-24

- A failed header or device transport turns off only that extension for the
  page: its calls throw `HEADER_NOT_SUPPORTED` / `DEVICE_NOT_SUPPORTED`, as on an
  older client, and `supports()` returns false for it. In 0.5.0 they threw
  `ACCESS_REVOKED`, which a page could take for the end of the visit.
  `ACCESS_REVOKED` is now reserved for the end of the visit (closed, revoked,
  navigated away, another identity).

## 0.5.0 — 2026-11-24

- `header_v1`: after `init()`, a page can change the Link header on clients that
  advertise it. `setBackButton()` picks the left button (`auto`, `back`, `close`,
  `hidden`); `setCloseConfirmation()` makes Link ask before the user closes the
  app; `setMenuItems()` adds up to five own items before the Link items of the ⋯
  menu, picked through `onMenuItem()`; `onMinimize()`, `onRestore()` and
  `minimize()` handle the ⌄ button; `setHeaderStyle({ icons })` sets the colour
  of the header buttons and `setHeaderStyle({ title: 'hidden' })` removes the
  title capsule; `setFullscreen()` shrinks the header to a small corner
  capsule for games; `setOrientation()` asks for landscape or portrait.
- `getInsets().controls` returns the rectangle of the ⋯ capsule, so a game in
  fullscreen keeps only that corner clear. 0 on older clients.
- `getHeaderLayout()` and `onHeaderLayoutChange()` return the rectangles of the
  left button, the title and the capsule, and the free gap in the header row, so
  a page can line up its own controls with the Link header. Null on older clients.
- The page cannot remove closing, minimizing or the Link menu items, and cannot
  set the title. On older clients every call throws `HEADER_NOT_SUPPORTED` and
  the header behaves as before.
- `onInsetsChange()` listeners now run once per frame in `requestAnimationFrame`
  (at the end of the task where it is unavailable), sharing one read of the
  variables with `onHeaderLayoutChange()`. A throwing listener no longer stops
  the others.
- `onPause()` / `onResume()` with the reason (minimized, background, locked,
  interrupted, overlay), `isPaused()`; `setSoundControl()` adds a Link mute item
  to the ⋯ menu, reported with `onSoundChange()` / `isMuted()`; `onClosing()` gives
  the page about 300 ms to save before the app closes.
- `device_v1`: `getDevice()` / `onDeviceChange()` return coarse device state —
  platform, Link version, performance class, thermal state, power saving and low
  battery, without a battery percentage or anything identifying. `supports(name)`
  tells whether an extension is available after `init()`.
- New error codes: `DEVICE_NOT_SUPPORTED`, `INVALID_DEVICE_LISTENER`, `HEADER_NOT_SUPPORTED`, `INVALID_HEADER_OPTION`,
  `INVALID_MENU_ITEMS`, `INVALID_HEADER_LISTENER`, `INVALID_LAYOUT_LISTENER`, `MINIMIZE_NOT_AVAILABLE`.
- `docs/host-bridge.md` describes the packets and what clients must enforce.
  No Link client implements `header_v1` yet.

## 0.4.0 — 2026-11-22

- Link draws its header as a transparent overlay above every Mini App. The new
  `@link-apps/miniapp/ui.css` provides `link-miniapp-page` and
  `link-miniapp-header`, which keep content clear of the header and the system
  bars on phones and desktop.
- `getInsets()` and `onInsetsChange()` return the header height and the safe
  areas in CSS pixels. They work without `init()` and return 0 outside Link and
  on older hosts.
- `@link-apps/miniapp/preview` draws a stand-in for the Link header in an
  ordinary browser for development.
- `docs/host-bridge.md` describes what Link clients provide: an edge-to-edge
  WebView, a transparent header and five CSS variables set at document start.

## 0.3.0 — 2026-11-18

- `init()` returns the optional `startParam`: the `start` value of the link that
  opened the Mini App (`https://linkm.me/miniapps/<slug>?start=<value>`), so a
  link, a message or a push can open a particular screen. Only 1 to 256 Latin
  letters, digits and `._-` reach the application; the value is untrusted input.
  Hosts released earlier simply omit it.

## 0.2.0 — 2026-10-29

- Added public `onBack(handler)` with unsubscribe, explicit handled/root results,
  cancellation signals and a document-wide dispatcher shared by SDK instances.
- Added `back_v1` document/event-bound event acknowledgements, replay protection,
  bounded waits and safe keep-open behavior on errors, timeout or late results.
- Added native-shaped and MessagePort Back fixtures; documented exact Android/iOS
  integration requirements. Device support is unverified.
- Extended the optional browser bridge with authenticated host capabilities.
- Documented native Back and close requirements; native/device integration
  remains separately verified.
- Development requires Node.js 24.22.1 or later.

## 0.1.0 — 2026-10-22

- `init()` and `close()` for the Link Mini Apps host bridge v1.
- `getUserInfo()` obtains the current scoped access token, validates the subject,
  and exposes only fields allowed by granted permissions.
- Expiring tokens are replaced by a new launch of the same application;
  `launchId` may change during a visit without closing the browser adapter.
- Optional browser host adapter with origin and nonce validation, a
  document-bound MessagePort, and revocation handling.
- Revocation invalidates in-flight UserInfo responses.
- Runtime validation of host response fields and typed errors that discard
  unexpected adapter messages and causes.
- ESM exports, TypeScript declarations, integration documentation, a server
  verification example, and package installation checks.

Authenticated production-browser `getUserInfo()` verification is deferred.
Native host implementations and device testing are separate from this JavaScript package.

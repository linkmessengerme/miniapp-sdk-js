# Link Mini Apps JavaScript SDK

`@link-apps/miniapp` connects a Mini App to its authorized Link host. It provides
launch context, fresh user information, and a request to close the application.
Version 0.7.0 adds `openLink()` and `downloadFile()`: Link opens an address in the
browser or downloads a file after asking the user.
Version 0.6.0 added `share()`: Link's chat picker with a link to your app.
Version 0.5.0 adds `header_v1`: a page can control the Link header, learn where its
controls are, and hear pause, sound and closing events; `device_v1` adds coarse
device state. Link clients that support them are being prepared.
Version 0.4.0 added layout classes and `getInsets()` for the transparent Link header.
Version 0.3.0 added `startParam`: a link can open a particular screen of your Mini App.
Version 0.2.0 added `onBack()` for host Back gestures.
ES modules and TypeScript declarations are included, with no runtime dependencies
or build step.

Native host implementations and device testing are separate from this package.
Authenticated production-browser `getUserInfo()` verification is still pending;
see the [verification status](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/verification.md).

## Installation

```sh
npm install @link-apps/miniapp
```

The runtime requires a modern browser or WebView with `fetch`, Web Crypto,
ReadableStream, and AbortController. The optional browser adapter also requires
MessageChannel. SDK development requires Node.js 24.22.1+. Run `nvm install` and
`nvm use` to select `.nvmrc`, then run `npm run check` locally
before publishing; `prepublishOnly` runs the same checks automatically.

## Launch and user information

Run the SDK in the main document after opening your Mini App from Link:

```js
import LinkMiniApp from '@link-apps/miniapp';

const context = await LinkMiniApp.init();
// context.user: { sub, name, username, avatarUrl }

const info = await LinkMiniApp.getUserInfo();
// { sub, name?, username?, avatarUrl?, phoneNumber?, phoneNumberVerified? }

// On a user action:
await LinkMiniApp.close();
```

`init()` obtains the current READY launch from the host and checks its origin,
environment, and expiry. It returns `idToken`, optional `accessToken`, `scopes`,
`user`, `appId`, `launchId`, `environment`, and `expiresAt` (Unix milliseconds).
The host authorizes the user and obtains consent before releasing this context.

### Opening a particular screen

A link to your Mini App may carry a value for it:

```
https://linkm.me/miniapps/<slug>?start=<value>
```

Link delivers the value unchanged as `context.startParam`; what it means is up
to you. It is 1 to 256 Latin letters, digits and `._-`, so it needs no URL
encoding. Without it, and on hosts released before SDK 0.3.0, the field is absent.

```js
const context = await LinkMiniApp.init();
// https://linkm.me/miniapps/shop?start=order.1042
const [kind, id] = (context.startParam ?? '').split('.');
if (kind === 'order' && /^\d+$/.test(id)) showOrder(id);
```

Anyone can write such a link, so treat the value as untrusted input: an
identifier you look up, never a URL to open, an API origin or proof of a right.
The host repeats the same value for the whole visit, including after a reload,
so apply it once when the page starts. Put such links in your posts, messages
and push notifications; the plain link without `start` opens the first screen.

Live requires HTTPS. Test also allows HTTP on `localhost`, `127.0.0.1`, or
`[::1]` when the exact origin, including its port, is registered for the app.
`sub` identifies a user within one application and environment.

Use `context.user` for display. To sign in to your own backend, send `idToken`
to your HTTPS endpoint, verify it on the server, and create your own session.
The Mini App never receives the primary Link account token.

## Sharing in Link chats (since 0.6.0)

`share()` opens Link's chat picker with a link to your app and an optional text.
The user picks chats, may edit the text, and sends. Use it to invite friends to
a game room or to send an episode:

```js
inviteButton.addEventListener('click', async () => {
  if (!LinkMiniApp.supports('share_v1')) return showCopyLink();
  const { outcome } = await LinkMiniApp.share({ start: `room.${roomId}`, text: 'Join my room' });
  if (outcome === 'shared') showToast('Invitation sent');
});
```

The message carries `https://linkm.me/miniapps/<slug>?start=<start>`. Whoever
taps it opens your app with that value in `context.startParam` (see
[Opening a particular screen](#opening-a-particular-screen)), so the room or
episode id must be something your app can look up and check by itself.

- Enable sharing for the environment in Console. Live needs review.
  `supports('share_v1')` is false until the app enables it and on older clients.
- Call it from a tap; otherwise it fails with `USER_GESTURE_REQUIRED`.
- `outcome` is `shared` or `cancelled`. Your app never learns who received the
  link or how many chats.
- The link always leads to your own app; you cannot share another URL.
- `start` follows the `startParam` rules; `text` is plain text up to 500
  characters with no control characters other than tab and line feed.

## Links and files outside the app (since 0.7.0)

Link has no new windows for a Mini App: `target="_blank"` and `window.open()`
lead to Link's question "Open {host} outside Link?", like any navigation to an
address outside your app. Two calls make this explicit and add downloads:

```js
docsLink.addEventListener('click', async event => {
  if (!LinkMiniApp.supports('open_link_v1')) return; // the ordinary link still works
  event.preventDefault();
  await LinkMiniApp.openLink(docsLink.href);
});

fileButton.addEventListener('click', async () => {
  if (!LinkMiniApp.supports('download_v1')) return location.assign(file.url);
  const { outcome } = await LinkMiniApp.downloadFile({ url: file.url, fileName: file.name });
  if (outcome === 'started') showToast('Downloading');
});
```

- `openLink(url)` asks the user and opens the address in the browser; Link's
  own links (`https://linkm.me/...`) open inside Link without a question. It
  returns `{ outcome: 'opened' | 'cancelled' }` and is available on every
  client that supports it, with no setting in Console.
- `downloadFile({ url, fileName })` asks "Download {fileName} from {host}?",
  then Link downloads the file itself, without your page's cookies, and saves it
  with the system's tools. It returns `{ outcome: 'started' | 'cancelled' }`;
  progress and errors after that are Link's. Any `https:` address works, with no
  setting in Console; redirects must stay on `https:`. `supports('download_v1')`
  is false on older clients.
- Signed file links usually expire in minutes: get a fresh one before the user
  taps, so that the call runs directly from the tap.
- `fileName` is 1–255 characters without `/`, `\`, control or bidi characters.
  Installers, scripts and Office files with macros (`.apk`, `.exe`, `.dmg`,
  `.pkg`, `.js`, `.xlsm`, … — see `BLOCKED_EXTENSIONS` in `links.js`) are
  refused.
- Both calls need a tap; otherwise they fail with `USER_GESTURE_REQUIRED`.
  Addresses must be absolute `https:` without a user name or password, up to
  2048 characters.

## Where the user is (unreleased)

`getLocation()` asks Link roughly where the user is. Link asks the user in its
own dialog, and the answer is rounded to about a kilometre before your app sees
it. Use it to suggest the nearest city or shop:

```js
nearbyButton.addEventListener('click', async () => {
  const place = await LinkMiniApp.getLocation();
  if (place.outcome === 'located') showNearest(place.latitude, place.longitude);
  else showCitySearch();
});
```

- Show the button only when `supports('location_v1')` is true, and always keep a
  way to choose a place by hand.
- Call it from a tap, never on start; otherwise it fails with
  `USER_GESTURE_REQUIRED`. This holds after the user allowed it too.
- `outcome` is `located`, `denied` (the user or the system said no) or
  `unavailable` (location is off or was not found in time). A refusal lasts
  until the app is opened again; do not ask repeatedly.
- "Allow" is remembered for your app only, and the user can take it back on the
  app's About page.
- `accuracy` is a radius in metres, never less than 1000.

## Permissions and fresh data

`getUserInfo()` calls `init()` to obtain the current scoped access token, then
requests `GET https://api-sdk.linkmessenger.me/miniapps/v1/userinfo`.
It checks that the subject matches the launch and returns only granted fields.
Concurrent calls share one request. Results are not cached, and an API error
never falls back to the initial profile as if it were fresh data.

The method does not accept tokens, user IDs, or scopes and does not request
consent. Configure permissions in Console before launch. `profile` is required;
`phone` requires project approval, environment configuration, and the user's
separate consent. Declining phone access does not prevent sign-in.
Changes to Live configuration require review.

```ts
import LinkMiniApp, { type MiniAppUserInfo } from '@link-apps/miniapp';

const info: MiniAppUserInfo = await LinkMiniApp.getUserInfo();
const phone = info.phoneNumber ?? null;
```

Missing fields are unavailable or not authorized. A phone number starts with
`+` followed by digits; its presence does not prove verification. The current
API does not supply `phoneNumberVerified`. Phone numbers are not included in
`context.user` or the ID token.

Launch tokens last 60 seconds. When a token is near expiry, the host creates a
new launch of the same app. Existing consent normally makes this silent;
`launchId` may change during a visit. The SDK asks the host for its current
token on each call. It sends the token only in `Authorization`, with cookies,
redirects, and caching disabled. Never put tokens in URLs, logs, or browser storage.

An integrator can configure a trusted API origin:

```js
import { createSDK } from '@link-apps/miniapp';

const miniApp = createSDK(window, { apiBaseUrl: trustedConfig.apiOrigin });
const info = await miniApp.getUserInfo();
```

Use an HTTPS origin with no path, query, fragment, or credentials. Do not take
this setting from a URL or untrusted user input. HTTP loopback is Test-only.

## Optional browser adapter

A trusted browser host can open a Mini App in a separate window:

```js
import LinkMiniApp from '@link-apps/miniapp';
import { installBrowserHost } from '@link-apps/miniapp/browser-host';

// Trusted build configuration, never a URL parameter.
installBrowserHost(window, { hostOrigin: 'http://localhost:3008' });
const context = await LinkMiniApp.init();
```

The adapter preserves an existing native bridge and checks the exact opener,
origin, and nonce. Scoped credentials travel over a document-bound MessagePort.
Revocation or document teardown closes the adapter and emits `linkminiapp:closed`;
handle this event by removing authorized content. Token expiry alone does not
close the channel: the host supplies a new launch on the next `init()`.

Your host must implement the documented protocol. Opening a Mini App URL in an
ordinary browser does not authorize it. See the browser-host guide for Next.js.

Public `LinkMiniApp` exposes `init`, `getUserInfo`, `onBack`, `close`, the layout
values and the header controls. Native Back routing requires a compatible host.

## Back (since 0.2.0)

Register after initialization, using your own modal/router APIs:

```js
await LinkMiniApp.init();
const unsubscribe = LinkMiniApp.onBack(() => {
  if (modal.isOpen()) { modal.close(); return true; }
  if (router.canGoBack()) { router.back(); return true; }
  return false; // Root: the host closes the entire Mini App.
});

// On component unmount:
// unsubscribe();
```

The host must advertise `back_v1`. Before successful `init()` or on an older host,
registration throws `BACK_NOT_SUPPORTED`. The newest active handler wins across
SDK instances. Unsubscribe is idempotent and restores the previous handler;
`false` closes immediately, without trying earlier handlers. No handler also
asks the host to close. Use app route state to determine root, not browser
`history.length`, which can include pages outside the Mini App.

A handler must return exactly `true` or `false`, synchronously or as a promise.
Errors, invalid results and the 1000 ms SDK deadline keep the Mini App open.
An async handler receives `{ signal }`: check `signal.aborted` before changing
UI after an await. Timeout, unsubscribe, close and teardown abort the signal;
late results are ignored. New Back events are ignored while a timed-out handler
is still running, so a slow router cannot be invoked twice. Keep handlers quick.
Duplicate host events do not invoke the handler twice.

`LinkMiniApp.close()` remains an explicit request to close the whole Mini App.
The client team must implement the
[event/ack protocol](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/host-bridge.md#back-extension-since-020)
and validate Android/iOS behavior. Local tests do not establish device support.

## Link header and screen edges

Link draws its header (Back, title, close and action buttons) as a transparent
overlay above your page, the same for every Mini App. Your page fills the whole
screen, and its content scrolls under the header. Keep your own content clear of
the header and the system bars with two classes:

```js
import '@link-apps/miniapp/ui.css';
```

```html
<body style="margin: 0">
  <main class="link-miniapp-page">
    <!-- Optional. As the first child it sticks to the top; its background
         reaches under the Link header and its content starts below it. -->
    <header class="link-miniapp-header">…</header>
    …
  </main>
</body>
```

`link-miniapp-page` starts its content below the Link header and away from the
notch, the rounded corners and the home indicator. Put your own spacing on
elements inside these two classes: a padding set on them replaces the offsets.
For elements with `position: fixed`, use the CSS variables directly, for example
`bottom: var(--link-miniapp-safe-area-bottom, 0px)`; the variables are listed in
the [host contract](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/host-bridge.md#client-header-and-insets-since-040).
Use them rather than `env(safe-area-inset-*)`, which does not know about the
Link header.

The same values are available in JavaScript, without `init()`:

```js
const { headerHeight, safeArea } = LinkMiniApp.getInsets();
const stop = LinkMiniApp.onInsetsChange(insets => layout(insets));
```

Outside Link and on older Link clients, which draw an opaque header above the
page, every value is `0`, so the same markup works everywhere.

To see the layout in an ordinary browser during development, draw a stand-in
for the Link header. It does nothing inside Link:

```js
if (import.meta.env.DEV) {
  const { installHeaderPreview } = await import('@link-apps/miniapp/preview');
  installHeaderPreview(window, { title: 'Shop' }); // or { device: 'desktop' }
}
```

## Controlling the header (since 0.5.0)

On clients that advertise `header_v1`, a page can change the Link header after
`init()`. Every call throws `HEADER_NOT_SUPPORTED` on older clients, where the
header keeps its usual behaviour, and also if the client stops accepting header
changes for this page; `ACCESS_REVOKED` means only that the visit has ended
(closed, revoked, navigated away). Wrap the setup in `try`:

```js
await LinkMiniApp.init();
try {
  LinkMiniApp.setMenuItems([
    { id: 'settings', title: 'Settings', icon: 'settings' },
    { id: 'rules', title: 'Rules' },
  ]);
  LinkMiniApp.onMenuItem(id => openScreen(id));
  LinkMiniApp.setCloseConfirmation(true);     // unsaved changes
  LinkMiniApp.onMinimize(() => game.pause());  // the page keeps running
  LinkMiniApp.onRestore(() => game.resume());
  LinkMiniApp.setHeaderStyle({ icons: 'light' }); // a dark page
  LinkMiniApp.setFullscreen(true);             // games: a small ⋯ | ⌄ capsule
  LinkMiniApp.setOrientation('landscape');     // games played sideways
} catch (error) {
  if (error.code !== 'HEADER_NOT_SUPPORTED') throw error;
}
```

- `setBackButton('auto' | 'back' | 'close' | 'hidden')` picks the left button.
  `auto`, the default, shows Back when the page can go back and Close otherwise.
  Back taps reach your `onBack()` handler.
- `setCloseConfirmation(true)` makes Link ask before the user closes the app with
  ✕, the menu, a gesture or Back. Minimizing and `LinkMiniApp.close()` never ask.
- `setMenuItems(items)` puts up to five items before the Link items of the ⋯
  menu. A title is plain text of 1 to 32 characters; an icon is one of the names
  in the `MenuIcon` type. The list replaces the previous one; `[]` removes it.
- `minimize()` minimizes the app as ⌄ does.
- `setFullscreen(true)` hides the title, the left button and the system bars; one
  small ⋯ | ⌄ capsule stays in the top right corner (Close is in the ⋯ menu).
  Keep only that corner clear:
  `getInsets().controls` (or `--link-miniapp-controls-top`, `-right`, `-width`,
  `-height`) gives its rectangle.
- On computers, the standard `element.requestFullscreen()` (from a click or key
  press) puts the app on the whole screen: the Link window goes full screen with
  only your page and the ⋯ | ⌄ capsule. Nothing to call in this package: engines
  such as Phaser and Unity WebGL and video players already use it. Check
  `document.fullscreenEnabled` and listen to `fullscreenchange`. The capsule hides
  after 3 seconds without mouse movement; its rectangle in `getHeaderLayout()`
  stays the same, so keep that corner clear. Escape leaves full screen and does
  not reach your page. On phones `setFullscreen(true)` already covers the screen.
- `setOrientation('landscape' | 'portrait' | 'auto')` turns the Mini App screen.
  Link returns to its own orientation when the app is minimized or closed. On
  phones in landscape the Link header is always compact.
- `setHeaderStyle({ title: 'hidden' })` removes the capsule with your app's icon
  and name, so the header row is yours: `getHeaderLayout().free` then spans from
  the left button to the ⋯ capsule. Link shows the name at the top of the ⋯ menu.
  `setHeaderStyle()` changes only the keys you pass.
- `getHeaderLayout()` returns where the Link controls are, in CSS pixels from the
  top left corner: `back` (✕ / ‹), `title`, `controls` (the capsule) and `free`, the
  gap in the header row that your own controls may use. A missing element is
  `null`. `onHeaderLayoutChange()` reports changes. Both work without `init()`.

  ```js
  const place = ({ free, controls }) => {
    if (free) Object.assign(search.style, { left: `${free.x}px`, top: `${free.y}px`, width: `${free.width}px`, height: `${free.height}px` });
    else if (controls) score.style.top = `${controls.y + controls.height + 8}px`;
  };
  place(LinkMiniApp.getHeaderLayout());
  LinkMiniApp.onHeaderLayoutChange(place);
  ```

- `onPause(reason => …)` / `onResume()` tell when the page is covered or hidden:
  minimized, Link in the background, the screen locked, a call, or a Link menu or
  dialog over the page. Pause a game there.
- `setSoundControl(true)` adds "Mute" to the ⋯ menu; Link remembers the
  choice and reports it with `onSoundChange(muted => …)`. Mute yourself: Link
  cannot mute a page.
- `onClosing(reason => …)` runs just before the app closes; save within about
  300 ms with synchronous storage or `navigator.sendBeacon`.
- `supports('device_v1')`, then `getDevice()` and `onDeviceChange()`: platform,
  performance class (`low`/`mid`/`high`), thermal state, power saving, low battery.
  Lower the frame rate or effects when `powerSaving`, `thermal` is `serious` or
  `performance` is `low`.
- System Back still reaches `onBack()` in fullscreen: in a game, open the pause
  menu there and return `true`.

Settings last until the page is reloaded or navigates to another document. The
user can always close and minimize the app, and the Link menu items always
remain. See the
[host contract](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/host-bridge.md#header-extension-since-050).

## Errors

Use `MiniAppError.code` for SDK calls. The SDK validates host responses and
normalizes adapter rejections without exposing raw host messages or causes.
Direct calls to the browser adapter may still reject with an ordinary `Error`.

| Code | Application action |
| --- | --- |
| `LINK_REQUIRED` | Ask the user to open the app from a compatible Link client |
| `AUTHORIZATION_REQUIRED` | Ask the host for a fresh authorized launch |
| `ACCESS_REVOKED` | Remove authorized content and end the current visit |
| `ORIGIN_NOT_ALLOWED`, `NOT_MAIN_FRAME` | Check the registered origin and main document |
| `HOST_TIMEOUT` | Check the host and offer a new launch |
| `HOST_ERROR` | Check the host integration and offer a new launch |
| `BACK_NOT_SUPPORTED` | Initialize first; Back requires the new SDK and a `back_v1` host |
| `INVALID_BACK_HANDLER` | Pass a function returning a boolean to `onBack` |
| `INVALID_INSETS_LISTENER` | Pass a function to `onInsetsChange` |
| `HEADER_NOT_SUPPORTED` | Keep your own UI: the client has no `header_v1`, `init()` has not finished, or the client stopped accepting header changes for this page. The rest of the SDK keeps working |
| `INVALID_HEADER_OPTION`, `INVALID_MENU_ITEMS`, `INVALID_HEADER_LISTENER`, `INVALID_LAYOUT_LISTENER` | Correct the arguments of the header call |
| `DEVICE_NOT_SUPPORTED` | Work without device state: no `device_v1`, `init()` has not finished, or the client stopped sending it for this page |
| `INVALID_DEVICE_LISTENER` | Pass a function to `onDeviceChange` |
| `SHARE_NOT_SUPPORTED` | Offer your own "copy link": sharing is off for the app in Console, or the client has no `share_v1` |
| `SHARE_IN_PROGRESS` | A chat picker is already open; wait for its result |
| `USER_GESTURE_REQUIRED` | Call `share()`, `openLink()`, `downloadFile()` or `getLocation()` directly from a tap |
| `INVALID_SHARE_REQUEST` | Correct `start` or `text` |
| `OPEN_LINK_NOT_SUPPORTED`, `DOWNLOAD_NOT_SUPPORTED` | Use an ordinary link: the client has no `open_link_v1` / `download_v1` |
| `OPEN_LINK_IN_PROGRESS`, `DOWNLOAD_IN_PROGRESS` | Link's question is already on screen; wait for its result |
| `INVALID_URL` | Pass an absolute `https:` address without credentials |
| `INVALID_DOWNLOAD_REQUEST` | Correct `url` or `fileName`; check that the file type is allowed |
| `LOCATION_NOT_SUPPORTED` | Let the user choose a place by hand: the client has no `location_v1` |
| `LOCATION_IN_PROGRESS` | An earlier `getLocation()` is waiting; use its result |
| `INVALID_LOCATION_REQUEST` | Call `getLocation()` without arguments |
| `MINIMIZE_NOT_AVAILABLE` | The app is already minimized or busy; nothing to do |
| `TRANSPORT`, `API_TIMEOUT`, `SERVICE_UNAVAILABLE` | Show a network error and let the user retry |
| `INVALID_CONFIG`, `INVALID_HOST_RESPONSE`, `INVALID_API_RESPONSE` | Correct the integration; discard the response |
| `HTTP_ERROR` | Handle another unsuccessful HTTP response |

A browser-blocked CORS response appears as `TRANSPORT`; JavaScript cannot read
its HTTP status. The SDK does not automatically retry 401/403 or request more
permissions. Older hosts without `access_token` support `init()`, but
`getUserInfo()` fails with `AUTHORIZATION_REQUIRED`.

## Documentation and development

- [Host bridge contract](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/host-bridge.md)
- [Your own backend and sessions](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/own-backend.md)
- [Browser host and Next.js](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/browser-host.md)
- [Release procedure](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/releasing.md)
- [Verification status](https://github.com/linkmessengerme/miniapp-sdk-js/blob/main/docs/verification.md)

`npm run check` verifies types, tests, and installation of the actual tarball in
an isolated project. The npm archive contains only the SDK, browser adapter,
layout stylesheet, header preview, declarations, README, changelog, and MIT license. The server verifier example,
tests, and repository documentation are not npm exports.

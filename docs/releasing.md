# Release procedure

The initial release is `@link-apps/miniapp@0.1.0`. npm publication is manual.
Run checks and create candidate archives locally. GitHub Actions is currently
disabled. See [verification status](verification.md).

## 0.7.1: downloads from any https address

Version 0.7.1 changes documentation and type comments only: `downloadFile()`
has no list of download addresses in Console. The code is the same as in 0.7.0.

## 0.7.0: links and files outside the app

Version 0.7.0 adds `openLink()` (`open_link_v1`) and `downloadFile()`
(`download_v1`). It changes no existing behavior: until a Link client
advertises the capabilities, both reject with `OPEN_LINK_NOT_SUPPORTED` /
`DOWNLOAD_NOT_SUPPORTED` and send nothing. `share()` keeps its behavior; its
code now shares one helper with the new calls.

## 0.6.0: sharing in Link chats

Version 0.6.0 adds `share()` and `share_v1`. It changes no existing behavior:
until a Link client advertises `share_v1` for an app that enabled sharing,
`share()` rejects with `SHARE_NOT_SUPPORTED` and sends nothing. Link clients
advertise the capability independently of this release.

## 0.5.1: header and device transport errors

Version 0.5.1 fixes only the error code after a failed `header_v1` or `device_v1`
transport: `HEADER_NOT_SUPPORTED` / `DEVICE_NOT_SUPPORTED` instead of
`ACCESS_REVOKED`. The API and the host contract are unchanged.

## 0.5.0: header control and device state

Version 0.5.0 adds `header_v1` (header control, `getHeaderLayout()`, pause, sound
and closing events) and `device_v1` (`getDevice()`, `onDeviceChange()`,
`supports()`). Every new call throws `HEADER_NOT_SUPPORTED` or
`DEVICE_NOT_SUPPORTED`, or returns null, until a Link client advertises the
capability, so the release changes nothing for existing pages. `getInsets()` gains
the additive `controls` field, and `onInsetsChange()` listeners now run once per
frame in `requestAnimationFrame` instead of synchronously inside the event.
Link clients advertise the capabilities independently of this release.

## 0.4.0: Link header and screen edges

Version 0.4.0 adds `ui.css`, `getInsets()`, `onInsetsChange()` and the header
preview. It changes no existing behavior: without the host's CSS variables every
value is 0. Link clients define the variables independently of this release.

## 0.3.0: start value of a link

Version 0.3.0 adds the optional `startParam` to the `init()` context. It changes
no existing behavior. Hosts start sending `start_param` independently of this release.

## 0.2.0: Back

Version 0.2.0 adds `onBack`, `back_v1` and authenticated host capabilities in the
browser adapter to the published 0.1.0 baseline. Do not overwrite that release.
Native client acceptance is a separate prerequisite for advertising the
capabilities in released clients.

## Verify the candidate

```sh
npm ci --ignore-scripts
npm run check
mkdir -p dist
npm pack --pack-destination dist
```

The checks cover SDK and adapter behavior, token verification, TypeScript, the
exact archive contents, and installation in an isolated consumer project.
Runtime files are JavaScript and do not require transpilation.
`prepublishOnly` automatically runs `npm run check` before publication.

Before release, review source, metadata, documentation, examples, and artifacts.
Use `Link Messenger <dev@linkmessenger.me>` for repository-local commit identity.
This setting does not change existing authors or commits created by GitHub's web UI.
Do not include local tooling, environment files, credentials, or user data.
Review reachable Git history separately before making any repository public;
a clean working tree or npm archive does not sanitize repository history.

## Browser verification

Use the candidate SDK in a real browser document on a registered Mini App origin.
Obtain a fresh launch through an authenticated Link host and call `getUserInfo()`.
Use the browser's actual fetch implementation with normal CORS enforcement.
A Node request, a supplied Origin header, or an API mock does not establish that
the production browser integration works.

Verify successful UserInfo, matching subject, granted fields only, absence of
phone without its scope, `Cache-Control: no-store`, and one valid CORS origin.
Also verify new tokens after expiry and rejection after revocation. Record only
status codes, field names, and boolean outcomes; do not record profile values,
phone numbers, subjects, ID tokens, or access tokens.

## Publish

1. Confirm successful local checks for the release revision and record the browser
   verification status. The `0.1.0` release proceeds with authenticated
   production-browser UserInfo verification explicitly deferred; it must not be
   reported as a successful production integration check.
2. Review the public source snapshot and make the documentation available.
3. Set the release date in the changelog and update unpublished-package notices.
4. Check `npm whoami` and publishing rights for `@link-apps`. Use 2FA or trusted
   publishing; keep credentials out of the repository.
5. Run `npm run check` and `npm publish --dry-run`; review the archive contents.
6. Publish from the verified clean checkout with `npm publish --access public`.
7. Verify `npm view @link-apps/miniapp@0.1.0 dist.integrity`, tag the release
   revision as `v0.1.0`, and create the GitHub release.
8. Install the registry package in a clean consumer project and verify both
   exports and TypeScript declarations.

Native host implementations and device E2E remain separate verification tasks.

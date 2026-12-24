import { documentBack } from './back.js';
import { readInsets, subscribeInsets, readHeaderLayout, subscribeHeaderLayout } from './insets.js';
import { documentHeader } from './header.js';
import { documentDevice } from './device.js';
import { SHARE_CAPABILITY, SHARE_TIMEOUT_MS, shareParams, shareResult } from './share.js';
import { OPEN_LINK_CAPABILITY, DOWNLOAD_CAPABILITY, LINK_TIMEOUT_MS, openLinkParams, downloadParams, openLinkResult, downloadResult } from './links.js';
import { LOCATION_CAPABILITY, LOCATION_TIMEOUT_MS, locationParams, locationResult } from './location.js';

export class MiniAppError extends Error {
  constructor(code) { super(code); this.name = "MiniAppError"; this.code = code; }
}

function allowsLocalHTTP(location, environment) {
  if (environment !== "ENVIRONMENT_TEST" || location?.protocol !== "http:") return false;
  try {
    const url = new URL(location.origin);
    return url.protocol === "http:" && url.origin === location.origin &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch { return false; }
}

const DEFAULT_API_BASE = "https://api-sdk.linkmessenger.me";
const MAX_USERINFO_BYTES = 64 * 1024;
const HOST_ERROR_CODES = new Set([
  "LINK_REQUIRED", "AUTHORIZATION_REQUIRED", "ACCESS_REVOKED", "ORIGIN_NOT_ALLOWED",
  "NOT_MAIN_FRAME", "HOST_TIMEOUT", "SERVICE_UNAVAILABLE", "HOST_ERROR", "INVALID_HOST_RESPONSE",
  "SHARE_NOT_SUPPORTED", "SHARE_IN_PROGRESS", "INVALID_SHARE_REQUEST", "USER_GESTURE_REQUIRED",
  "OPEN_LINK_NOT_SUPPORTED", "OPEN_LINK_IN_PROGRESS", "INVALID_URL",
  "DOWNLOAD_NOT_SUPPORTED", "DOWNLOAD_IN_PROGRESS", "INVALID_DOWNLOAD_REQUEST",
  "LOCATION_NOT_SUPPORTED", "LOCATION_IN_PROGRESS", "INVALID_LOCATION_REQUEST",
]);

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

function apiOrigin(value) {
  try {
    const url = new URL(value);
    if (typeof value !== "string" || /[\s\\]/.test(value) || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash ||
        !(url.protocol === "https:" || allowsLocalHTTP(url, "ENVIRONMENT_TEST"))) throw new Error();
    return url;
  } catch { throw new MiniAppError("INVALID_CONFIG"); }
}

async function readUserInfo(response) {
  if (response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json" ||
      Number(response.headers.get("content-length")) > MAX_USERINFO_BYTES || !response.body) {
    throw new MiniAppError("INVALID_API_RESPONSE");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_USERINFO_BYTES) throw new MiniAppError("INVALID_API_RESPONSE");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new MiniAppError("INVALID_API_RESPONSE"); }
}

function userInfo(data, context) {
  const invalid = () => { throw new MiniAppError("INVALID_API_RESPONSE"); };
  if (!data || data.sub !== context.user.sub) invalid();
  const result = { sub: data.sub };
  if (context.scopes.includes("profile") && data.profile != null) {
    if (typeof data.profile !== "object" || Array.isArray(data.profile)) invalid();
    for (const [wire, field] of [["name", "name"], ["username", "username"], ["avatar_url", "avatarUrl"]]) {
      if (data.profile[wire] != null) {
        if (typeof data.profile[wire] !== "string") invalid();
        result[field] = data.profile[wire];
      }
    }
  }
  if (context.scopes.includes("phone") && data.phone_number != null) {
    if (typeof data.phone_number !== "string" || !/^\+[0-9]{7,15}$/.test(data.phone_number)) invalid();
    result.phoneNumber = data.phone_number;
    if (data.phone_number_verified != null) {
      if (typeof data.phone_number_verified !== "boolean") invalid();
      result.phoneNumberVerified = data.phone_number_verified;
    }
  }
  return Object.freeze(result);
}

// The host injects a promise-based adapter only into the authorized top-level
// document. The SDK never accepts tokens from URLs, storage or postMessage.
export function createSDK(scope = globalThis, { apiBaseUrl = DEFAULT_API_BASE } = {}) {
  const api = apiOrigin(apiBaseUrl);
  const back = documentBack(scope, code => new MiniAppError(code));
  const header = documentHeader(scope, code => new MiniAppError(code));
  const device = documentDevice(scope, code => new MiniAppError(code));
  let pending, pendingUserInfo, current, generation = 0, closed = false;
  // Requests a page starts from a tap and Link answers after asking the user; one per method.
  const actions = new Map();
  // The browser adapter can be revoked while an API response is in flight.
  // Invalidate that response even when the application has not called close().
  scope.addEventListener?.("linkminiapp:closed", () => {
    closed = true; generation++; current = undefined;
  }, { once: true });
  async function request(method, params, timeoutMs = 10000) {
    if ("top" in scope && scope.top !== scope) throw new MiniAppError("NOT_MAIN_FRAME");
    const bridge = scope.__LinkMiniAppHost;
    if (!bridge || typeof bridge.request !== "function") throw new MiniAppError("LINK_REQUIRED");
    const requestId = scope.crypto.randomUUID();
    let timer;
    try {
      let response = await Promise.race([
        Promise.resolve().then(() => bridge.request(params === undefined
          ? { version: 1, request_id: requestId, method }
          : { version: 1, request_id: requestId, method, params })).catch(error => {
          // Native and browser adapters may reject with ordinary errors. Never
          // expose their arbitrary messages, causes, or response payloads.
          const code = error?.code ?? error?.message;
          throw new MiniAppError(HOST_ERROR_CODES.has(code) ? code : "HOST_ERROR");
        }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new MiniAppError("HOST_TIMEOUT")), timeoutMs); })
      ]);
      if (typeof response === "string") {
        if (response.length > 65536) throw new MiniAppError("INVALID_HOST_RESPONSE");
        try { response = JSON.parse(response); }
        catch { throw new MiniAppError("INVALID_HOST_RESPONSE"); }
      }
      if (!isRecord(response) || response.version !== 1 || response.request_id !== requestId) throw new MiniAppError("INVALID_HOST_RESPONSE");
      if (response.error != null) {
        if (!isRecord(response.error) || typeof response.error.code !== "string" ||
            !/^[A-Z][A-Z0-9_]{0,63}$/.test(response.error.code) || response.result != null) {
          throw new MiniAppError("INVALID_HOST_RESPONSE");
        }
        throw new MiniAppError(response.error.code);
      }
      return response.result;
    } finally { clearTimeout(timer); }
  }
  // share, open_link, download_file, location: `code` prefixes the *_NOT_SUPPORTED and *_IN_PROGRESS errors.
  function action(method, capability, code, makeParams, timeoutMs, parse) {
    let params;
    try { params = makeParams(); } catch (error) { return Promise.reject(new MiniAppError(error)); }
    if (closed || back.closed) return Promise.reject(new MiniAppError("ACCESS_REVOKED"));
    if ("top" in scope && scope.top !== scope) return Promise.reject(new MiniAppError("NOT_MAIN_FRAME"));
    if (actions.has(method)) return Promise.reject(new MiniAppError(`${code}_IN_PROGRESS`));
    // Checked before any await. The host enforces its own gesture rule as well.
    if (scope.navigator?.userActivation?.isActive === false) return Promise.reject(new MiniAppError("USER_GESTURE_REQUIRED"));
    const bridge = scope.__LinkMiniAppHost;
    const running = (async () => {
      const before = await sdk.init();
      if (scope.__LinkMiniAppHost !== bridge) throw new MiniAppError("ACCESS_REVOKED");
      if (!Array.isArray(bridge.capabilities) || !bridge.capabilities.includes(capability)) throw new MiniAppError(`${code}_NOT_SUPPORTED`);
      let result;
      try { result = parse(await request(method, params, timeoutMs)); }
      catch (error) { throw error instanceof MiniAppError ? error : new MiniAppError(error); }
      // A refreshed launch is fine; another account, app or environment is not.
      if (closed || back.closed || scope.__LinkMiniAppHost !== bridge || !current || current.appId !== before.appId ||
          current.environment !== before.environment || current.user.sub !== before.user.sub) throw new MiniAppError("ACCESS_REVOKED");
      return result;
    })().finally(() => { actions.delete(method); });
    actions.set(method, running);
    return running;
  }
  const sdk = Object.freeze({
    init() {
      if (closed || back.closed) return Promise.reject(new MiniAppError("ACCESS_REVOKED"));
      if (pending) return pending;
      pending = (async () => {
        const bridge = scope.__LinkMiniAppHost;
        const launch = await request("init");
        if (closed || back.closed || scope.__LinkMiniAppHost !== bridge) throw new MiniAppError("ACCESS_REVOKED");
        if (!isRecord(launch)) throw new MiniAppError("INVALID_HOST_RESPONSE");
        if (launch.result !== "LAUNCH_RESULT_READY") throw new MiniAppError("AUTHORIZATION_REQUIRED");
        const ready = launch.ready;
        const web = ready?.web;
        if (!isRecord(ready) || !isRecord(web) ||
            ![launch.launch_id, ready.app_id, ready.sub, ready.expires_at, web.id_token].every(isNonEmptyString) ||
            (ready.access_token != null && typeof ready.access_token !== "string") ||
            (ready.start_param != null && typeof ready.start_param !== "string") ||
            (ready.profile != null && (!isRecord(ready.profile) ||
              ["name", "username", "avatar_url"].some(field => ready.profile[field] != null && typeof ready.profile[field] !== "string")))) {
          throw new MiniAppError("INVALID_HOST_RESPONSE");
        }
        const expiresAt = Date.parse(ready.expires_at);
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw new MiniAppError("AUTHORIZATION_REQUIRED");
        if (!(scope.location?.protocol === "https:" || allowsLocalHTTP(scope.location, ready.environment)) || !Array.isArray(web.allowed_origins) ||
            !web.allowed_origins.includes(scope.location.origin)) throw new MiniAppError("ORIGIN_NOT_ALLOWED");
        if (!["ENVIRONMENT_TEST", "ENVIRONMENT_LIVE"].includes(ready.environment) ||
            !web.allowed_origins.every(origin => typeof origin === "string") ||
            (ready.scopes != null && (!Array.isArray(ready.scopes) || !ready.scopes.every(s => typeof s === "string")))) {
          throw new MiniAppError("INVALID_HOST_RESPONSE");
        }
        const context = Object.freeze({
          idToken: web.id_token,
          accessToken: typeof ready.access_token === "string" ? ready.access_token : undefined,
          scopes: Object.freeze(Array.isArray(ready.scopes) ? [...ready.scopes] : ["profile"]),
          user: Object.freeze({ sub: ready.sub, name: ready.profile?.name || "", username: ready.profile?.username || "", avatarUrl: ready.profile?.avatar_url || "" }),
          appId: ready.app_id, launchId: launch.launch_id, environment: ready.environment, expiresAt,
          // The value of "start" from the link that opened the app. Whoever made the
          // link chose it, so only the documented shape ever reaches the application.
          startParam: typeof ready.start_param === "string" && /^[A-Za-z0-9._-]{1,256}$/.test(ready.start_param) ? ready.start_param : undefined
        });
        if (current && (current.launchId !== context.launchId || current.appId !== context.appId ||
            current.user.sub !== context.user.sub || current.environment !== context.environment ||
            current.scopes.join(" ") !== context.scopes.join(" "))) generation++;
        back.connect(bridge, context);
        // header_v1 is optional: a broken header transport turns off only the header.
        header.connect(bridge, context);
        device.connect(bridge, context);
        if (back.closed) throw new MiniAppError("ACCESS_REVOKED");
        current = context;
        return context;
      })().catch(error => { generation++; current = undefined; throw error; })
        .finally(() => { pending = undefined; });
      return pending;
    },
    getUserInfo() {
      if (closed || back.closed) return Promise.reject(new MiniAppError("ACCESS_REVOKED"));
      if (pendingUserInfo) return pendingUserInfo;
      pendingUserInfo = (async () => {
        // Ask the host for the current token each time; it may reissue it as a new launch.
        const context = await sdk.init();
        const ticket = generation, origin = scope.location.origin;
        if (!/^ma_[A-Za-z0-9_-]{43}$/.test(context.accessToken ?? "")) throw new MiniAppError("AUTHORIZATION_REQUIRED");
        if (api.protocol !== "https:" && !allowsLocalHTTP(api, context.environment)) throw new MiniAppError("INVALID_CONFIG");
        if (typeof scope.fetch !== "function") throw new MiniAppError("TRANSPORT");
        const endpoint = `${api.origin}/miniapps/v1/userinfo`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const response = await scope.fetch(endpoint, {
            method: "GET",
            headers: { Authorization: `Bearer ${context.accessToken}`, Accept: "application/json" },
            credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
            signal: controller.signal,
          });
          if (response.redirected || response.url !== endpoint) throw new MiniAppError("INVALID_API_RESPONSE");
          if (response.status !== 200) {
            if (response.body) await response.body.cancel().catch(() => {});
            throw new MiniAppError(({ 401: "AUTHORIZATION_REQUIRED", 403: "ACCESS_REVOKED", 503: "SERVICE_UNAVAILABLE" })[response.status] || "HTTP_ERROR");
          }
          const info = userInfo(await readUserInfo(response), context);
          if (closed || back.closed || ticket !== generation) throw new MiniAppError("ACCESS_REVOKED");
          if (scope.location.origin !== origin || ("top" in scope && scope.top !== scope)) throw new MiniAppError("ORIGIN_NOT_ALLOWED");
          if (context.expiresAt <= Date.now()) throw new MiniAppError("AUTHORIZATION_REQUIRED");
          return info;
        } catch (error) {
          if (error instanceof MiniAppError) throw error;
          throw new MiniAppError(controller.signal.aborted ? "API_TIMEOUT" : "TRANSPORT");
        } finally { clearTimeout(timer); controller.abort(); }
      })().finally(() => { pendingUserInfo = undefined; });
      return pendingUserInfo;
    },
    onBack: back.onBack,
    // Layout values only; available before init(), after close() and outside Link.
    getInsets: () => readInsets(scope),
    onInsetsChange: listener => subscribeInsets(scope, listener, code => new MiniAppError(code)),
    getHeaderLayout: () => readHeaderLayout(scope),
    onHeaderLayoutChange: listener => subscribeHeaderLayout(scope, listener, code => new MiniAppError(code)),
    // header_v1: after init(), only on hosts that advertise it.
    setBackButton: header.setBackButton,
    setCloseConfirmation: header.setCloseConfirmation,
    setMenuItems: header.setMenuItems,
    onMenuItem: header.onMenuItem,
    onMinimize: header.onMinimize,
    onRestore: header.onRestore,
    setHeaderStyle: header.setHeaderStyle,
    setFullscreen: header.setFullscreen,
    setOrientation: header.setOrientation,
    setSoundControl: header.setSoundControl,
    isMuted: header.isMuted,
    isPaused: header.isPaused,
    onPause: header.onPause,
    onResume: header.onResume,
    onSoundChange: header.onSoundChange,
    onClosing: header.onClosing,
    async minimize() {
      if (closed) throw new MiniAppError("ACCESS_REVOKED");
      header.ready();
      await request("minimize");
    },
    // share_v1: Link's own chat picker with a link to this app; see share.js.
    share: options => action("share", SHARE_CAPABILITY, "SHARE", () => shareParams(options), SHARE_TIMEOUT_MS, shareResult),
    // open_link_v1 and download_v1: Link asks the user, then opens or downloads; see links.js.
    openLink: url => action("open_link", OPEN_LINK_CAPABILITY, "OPEN_LINK", () => openLinkParams(url), LINK_TIMEOUT_MS, openLinkResult),
    downloadFile: options => action("download_file", DOWNLOAD_CAPABILITY, "DOWNLOAD", () => downloadParams(options), LINK_TIMEOUT_MS, downloadResult),
    // location_v1: roughly where the user is, with the user's consent in Link's own dialog; see location.js.
    getLocation: (...args) => action("location", LOCATION_CAPABILITY, "LOCATION", () => locationParams(args), LOCATION_TIMEOUT_MS, locationResult),
    // A capability is supported only after init() and only when the host provides all of it.
    supports(name) {
      if (closed || !current || typeof name !== 'string') return false;
      if (name === 'back_v1') return back.supported;
      if (name === 'header_v1') return header.supported;
      if (name === 'device_v1') return device.supported;
      const bridge = scope.__LinkMiniAppHost;
      return Array.isArray(bridge?.capabilities) && bridge.capabilities.includes(name) && /^[a-z][a-z0-9_]{0,31}$/.test(name);
    },
    getDevice: device.getDevice,
    onDeviceChange: device.onDeviceChange,
    async close() { back.stop(); header.stop(); device.stop(); closed = true; generation++; current = undefined; await request("close"); }
  });
  return sdk;
}

export const LinkMiniApp = createSDK();
export default LinkMiniApp;
if (typeof window !== "undefined") Object.defineProperty(window, "LinkMiniApp", { value: LinkMiniApp, configurable: false });

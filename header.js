// header_v1: the page asks the Link client to change its header (see
// docs/host-bridge.md). One state per document, shared by the default and
// createSDK instances, because there is one header per document. The SDK always
// sends the whole desired state with an increasing revision, so the host applies
// the latest one and a lost or repeated packet cannot leave a half-applied header.
import { validDocumentId } from './back.js';

export const HEADER_CAPABILITY = 'header_v1';
// Added after header_v1 itself: a host advertises it next to header_v1 when it keeps
// `screen_protection` of the state. The field is sent only to such a host.
export const SCREEN_PROTECTION_CAPABILITY = 'screen_protection_v1';
export const MAX_MENU_ITEMS = 5;
export const MAX_MENU_TITLE = 32;
// A user-perceived character can carry any number of combining marks; this keeps
// the whole state far below the 8 KiB packet limit of the contract.
export const MAX_MENU_TITLE_UNITS = 128;
export const BACK_BUTTON_MODES = Object.freeze(['auto', 'back', 'close', 'hidden']);
export const HEADER_ICON_STYLES = Object.freeze(['auto', 'light', 'dark']);
export const HEADER_TITLE_MODES = Object.freeze(['shown', 'hidden']);
export const ORIENTATIONS = Object.freeze(['auto', 'portrait', 'landscape']);
// Names of icons drawn by Link. Pages cannot pass images or URLs.
export const MENU_ICONS = Object.freeze(['settings', 'info', 'help', 'star', 'bookmark', 'edit',
  'search', 'bell', 'user', 'gift', 'cart', 'list', 'chat', 'sound', 'mute', 'pause', 'play', 'restart', 'rules']);
export const HEADER_EVENTS = Object.freeze(['menu_item', 'minimize', 'restore', 'pause', 'resume', 'sound', 'closing',
  'screenshot']);
// Why the page is not in front: minimized, Link in the background, screen locked,
// an interruption such as a call or Siri, or a Link overlay (menu, dialog, sheet).
export const PAUSE_REASONS = Object.freeze(['minimized', 'background', 'locked', 'interrupted', 'overlay']);
// Who closes the app: the user, Link making room for another app, or a revocation
// (access withdrawn, sign-out, account switch). LinkMiniApp.close() sends nothing.
export const CLOSING_REASONS = Object.freeze(['user', 'evicted', 'revoked']);

const MENU_ID = /^[a-z0-9_-]{1,32}$/;
// Control characters, line and paragraph separators and bidirectional overrides.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const documents = new WeakMap();
const UNAVAILABLE = Symbol('transport failed');
let segmenter;
const graphemes = text => {
  if (segmenter === undefined) segmenter = typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  return segmenter ? [...segmenter.segment(text)].length : [...text].length;
};

export const defaultHeaderState = () => ({
  back_button: 'auto', close_confirmation: false, menu_items: [], icons: 'auto', title: 'shown', fullscreen: false,
  orientation: 'auto', sound_control: false,
});

export function isHeaderEvent(packet, documentId) {
  if (packet?.version !== 1 || packet.type !== 'link-miniapp:header-event' ||
      packet.document_id !== documentId || !Number.isSafeInteger(packet.event_id) ||
      packet.event_id <= 0 || !HEADER_EVENTS.includes(packet.event)) return false;
  const extra = Object.keys(packet).filter(key => !['version', 'type', 'document_id', 'event_id', 'event'].includes(key));
  const only = (key, valid) => extra.length === 1 && extra[0] === key && valid(packet[key]);
  switch (packet.event) {
    case 'menu_item': return only('item_id', v => typeof v === 'string' && MENU_ID.test(v));
    case 'pause': return only('reason', v => PAUSE_REASONS.includes(v));
    case 'closing': return only('reason', v => CLOSING_REASONS.includes(v));
    case 'sound': return only('muted', v => typeof v === 'boolean');
    default: return extra.length === 0;
  }
}

// Returns a frozen wire copy or throws INVALID_MENU_ITEMS.
export function menuItems(items, failure) {
  const invalid = () => { throw failure('INVALID_MENU_ITEMS'); };
  if (!Array.isArray(items) || items.length > MAX_MENU_ITEMS) invalid();
  const ids = new Set();
  return Object.freeze(items.map(item => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) invalid();
    const { id, title, icon } = item;
    if (typeof id !== 'string' || !MENU_ID.test(id) || ids.has(id)) invalid();
    ids.add(id);
    if (typeof title !== 'string' || UNSAFE_TEXT.test(title)) invalid();
    const text = title.trim();
    // Length in user-perceived characters, so an emoji or a letter with combining marks counts once.
    const length = graphemes(text);
    if (length < 1 || length > MAX_MENU_TITLE || text.length > MAX_MENU_TITLE_UNITS) invalid();
    if (icon !== undefined && !MENU_ICONS.includes(icon)) invalid();
    return Object.freeze(icon === undefined ? { id, title: text } : { id, title: text, icon });
  }));
}

export function documentHeader(scope, failure) {
  if (documents.has(scope)) return documents.get(scope);
  let bridge, documentId, origin, identity, detach, protectable = false;
  let stopped = false, scheduled = false, revision = 0, lastEvent = 0, lastSent = JSON.stringify(defaultHeaderState());
  let state = defaultHeaderState();
  const listeners = Object.fromEntries(HEADER_EVENTS.map(event => [event, new Set()]));
  let muted = false, paused = false;
  const sameDocument = () => !stopped && scope.__LinkMiniAppHost === bridge &&
    bridge.documentId === documentId && scope.location?.origin === origin &&
    (!('top' in scope) || scope.top === scope);

  // Two ways the header ends. Teardown or replacement of the document (close,
  // revocation, navigation, another identity) ends the visit: calls then throw
  // ACCESS_REVOKED. A failed transport to the client only turns the header off for
  // this document: calls then throw HEADER_NOT_SUPPORTED, as on an older client,
  // so the page keeps its own UI and the rest of the SDK keeps working.
  let unavailable = false;
  function stop(reason) {
    if (stopped) { if (reason !== UNAVAILABLE) unavailable = false; return; }
    stopped = true; unavailable = reason === UNAVAILABLE;
    for (const set of Object.values(listeners)) set.clear();
    try { detach?.(); } catch { /* The host is already being torn down. */ }
  }
  function report(error) {
    // A failing application listener must not stop other listeners or the bridge.
    if (typeof scope.reportError === 'function') { try { scope.reportError(error); return; } catch { /* fall through */ } }
    setTimeout(() => { throw error; });
  }
  function flush() {
    scheduled = false;
    if (!sameDocument()) { stop(); return; }
    // Nothing is sent when the state equals what the host already has, so a page
    // may call a setter from a scroll handler without crossing the native bridge.
    const text = JSON.stringify(state);
    if (text === lastSent) return;
    lastSent = text;
    const packet = Object.freeze({ version: 1, type: 'link-miniapp:header-state',
      document_id: documentId, revision: ++revision, state: Object.freeze({ ...state }) });
    try { Promise.resolve(bridge.setHeaderState(packet)).catch(() => stop(UNAVAILABLE)); }
    catch { stop(UNAVAILABLE); }
  }
  // Calls made together, before the next microtask checkpoint, produce one packet,
  // so the header does not flicker.
  function change(next) {
    state = { ...state, ...next };
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  }
  function receive(packet) {
    if (!sameDocument()) { stop(); return; }
    if (!isHeaderEvent(packet, documentId) || packet.event_id <= lastEvent) return;
    lastEvent = packet.event_id;
    // A tap on an item the page has removed since the menu opened is dropped.
    if (packet.event === 'menu_item' && !state.menu_items.some(item => item.id === packet.item_id)) return;
    // Sound events matter only to a page that asked for the Link mute item.
    if (packet.event === 'sound') { if (!state.sound_control || packet.muted === muted) return; muted = packet.muted; }
    // A screenshot is reported only while the page asks for screen protection.
    if (packet.event === 'screenshot' && state.screen_protection !== true) return;
    // A repeated pause or resume is not reported twice.
    if (packet.event === 'pause') { if (paused) return; paused = true; }
    if (packet.event === 'resume') { if (!paused) return; paused = false; }
    const value = { menu_item: packet.item_id, pause: packet.reason, closing: packet.reason, sound: packet.muted }[packet.event];
    const set = listeners[packet.event];
    for (const listener of [...set]) {
      if (!set.has(listener)) continue; // Removed by an earlier listener.
      try {
        const result = value === undefined ? listener() : listener(value);
        if (typeof result?.then === 'function') Promise.resolve(result).catch(report);
      } catch (error) { report(error); }
    }
  }
  function ready() {
    if (stopped) throw failure(unavailable ? 'HEADER_NOT_SUPPORTED' : 'ACCESS_REVOKED');
    if (!bridge) throw failure('HEADER_NOT_SUPPORTED');
    if (!sameDocument()) { stop(); throw failure('ACCESS_REVOKED'); }
  }
  function subscribe(event, listener) {
    if (typeof listener !== 'function') throw failure('INVALID_HEADER_LISTENER');
    ready();
    const entry = value => listener(value);
    listeners[event].add(entry);
    return () => { listeners[event].delete(entry); };
  }
  function option(valid) { if (!valid) throw failure('INVALID_HEADER_OPTION'); }

  const api = {
    get closed() { return stopped; },
    get supported() { return Boolean(bridge) && sameDocument(); },
    get screenProtectionSupported() { return protectable && Boolean(bridge) && sameDocument(); },
    stop,
    ready,
    connect(next, context) {
      if (stopped) return;
      const nextIdentity = JSON.stringify([context.appId, context.user.sub, context.environment]);
      if (bridge) {
        if (!sameDocument() || next !== bridge || nextIdentity !== identity) stop();
        return;
      }
      if (!Array.isArray(next?.capabilities) || !next.capabilities.includes(HEADER_CAPABILITY) ||
          !validDocumentId(next.documentId) || typeof next.setHeaderState !== 'function' ||
          typeof next.subscribeHeader !== 'function') return;
      bridge = next; documentId = next.documentId; origin = scope.location?.origin; identity = nextIdentity;
      protectable = next.capabilities.includes(SCREEN_PROTECTION_CAPABILITY);
      try {
        detach = bridge.subscribeHeader(receive);
        if (typeof detach !== 'function') throw Error();
        if (stopped) detach();
      } catch { stop(UNAVAILABLE); }
    },
    setBackButton(mode) {
      option(BACK_BUTTON_MODES.includes(mode)); ready(); change({ back_button: mode });
    },
    setCloseConfirmation(enabled) {
      option(typeof enabled === 'boolean'); ready(); change({ close_confirmation: enabled });
    },
    setMenuItems(items) {
      const wire = menuItems(items, failure); ready(); change({ menu_items: wire });
    },
    setHeaderStyle(style) {
      // Only the keys given change; the others keep their current value.
      const keys = style !== null && typeof style === 'object' && !Array.isArray(style) ? Object.keys(style) : [];
      option(keys.length > 0 && keys.every(key => key === 'icons' || key === 'title') &&
        (!('icons' in style) || HEADER_ICON_STYLES.includes(style.icons)) &&
        (!('title' in style) || HEADER_TITLE_MODES.includes(style.title)));
      ready();
      change({ ...(style.icons !== undefined && { icons: style.icons }), ...(style.title !== undefined && { title: style.title }) });
    },
    setFullscreen(enabled) {
      option(typeof enabled === 'boolean'); ready(); change({ fullscreen: enabled });
    },
    setOrientation(orientation) {
      option(ORIENTATIONS.includes(orientation)); ready(); change({ orientation });
    },
    // No screenshots, recording or mirroring of the page while it is on screen.
    // Only on hosts with screen_protection_v1, so an older host never sees the field.
    setScreenProtection(enabled) {
      option(typeof enabled === 'boolean'); ready();
      if (!protectable) throw failure('SCREEN_PROTECTION_NOT_SUPPORTED');
      change({ screen_protection: enabled });
    },
    setSoundControl(enabled) {
      option(typeof enabled === 'boolean'); ready(); change({ sound_control: enabled });
      if (!enabled) muted = false;
    },
    // Current values; false outside Link and on hosts without header_v1.
    isMuted: () => muted,
    isPaused: () => paused,
    onPause: listener => subscribe('pause', listener),
    onResume: listener => subscribe('resume', listener),
    onSoundChange: listener => subscribe('sound', listener),
    onClosing: listener => subscribe('closing', listener),
    onMenuItem: listener => subscribe('menu_item', listener),
    onMinimize: listener => subscribe('minimize', listener),
    onRestore: listener => subscribe('restore', listener),
    onScreenshot: listener => subscribe('screenshot', listener),
  };
  documents.set(scope, api);
  scope.addEventListener?.('linkminiapp:closed', stop, { once: true });
  scope.addEventListener?.('pagehide', stop, { once: true });
  scope.addEventListener?.('pageshow', event => { if (event.persisted) stop(); });
  return api;
}

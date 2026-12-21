// open_link_v1 and download_v1: the page asks Link to open an address outside
// Link or to download a file. Link asks the user itself, so the page learns only
// whether the user agreed.
export const OPEN_LINK_CAPABILITY = 'open_link_v1';
export const DOWNLOAD_CAPABILITY = 'download_v1';
// The question stays on screen as long as the user keeps it; this only bounds the wait.
export const LINK_TIMEOUT_MS = 10 * 60 * 1000;
export const MAX_URL_LENGTH = 2048;
export const MAX_FILE_NAME = 255;
// Files that install or run code on a click, and Office files with macros. Link
// does not download them for a page.
export const BLOCKED_EXTENSIONS = Object.freeze([
  'apk', 'aab', 'apks', 'xapk', 'ipa', 'exe', 'msi', 'msix', 'appx', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl',
  'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'hta', 'lnk', 'reg', 'jar', 'dmg', 'pkg', 'mpkg', 'app', 'command',
  'deb', 'rpm', 'appimage', 'docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'pptm', 'potm', 'ppam',
]);

// C0/C1 controls and bidi embeddings, overrides and isolates, which can make a
// name read differently from the file that is saved.
const FORBIDDEN_NAME = /[\u0000-\u001F\u007F-\u009F/\\‪-‮⁦-⁩]/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// An absolute https address without credentials, in its normalized form, or undefined.
function httpsURL(value) {
  if (typeof value !== 'string') return;
  let url;
  try { url = new URL(value); } catch { return; }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > MAX_URL_LENGTH) return;
  return url.href;
}

function validFileName(value) {
  if (typeof value !== 'string' || value.trim() === '' || value === '.' || value === '..' ||
      FORBIDDEN_NAME.test(value) || value.isWellFormed?.() === false || [...value].length > MAX_FILE_NAME) return false;
  // Windows drops trailing dots and spaces, so "setup.exe." is still an .exe.
  const name = value.replace(/[. ]+$/, ''), dot = name.lastIndexOf('.');
  return dot < 0 || !BLOCKED_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

// Application argument → wire params. Throws the code only.
export function openLinkParams(url) {
  const href = httpsURL(url);
  if (!href) throw 'INVALID_URL';
  return { url: href };
}

export function downloadParams(options) {
  if (!record(options) || Object.keys(options).some(key => key !== 'url' && key !== 'fileName')) throw 'INVALID_DOWNLOAD_REQUEST';
  const url = httpsURL(options.url);
  if (!url || !validFileName(options.fileName)) throw 'INVALID_DOWNLOAD_REQUEST';
  return { url, file_name: options.fileName };
}

// Same rules for a packet arriving at a host adapter.
export function isOpenLinkParams(params) {
  return record(params) && Object.keys(params).length === 1 && httpsURL(params.url) === params.url;
}

export function isDownloadParams(params) {
  return record(params) && Object.keys(params).length === 2 && httpsURL(params.url) === params.url &&
    validFileName(params.file_name);
}

// Host result → the only value the page sees.
const outcome = outcomes => value => {
  if (!record(value) || !outcomes.includes(value.outcome)) throw 'INVALID_HOST_RESPONSE';
  return Object.freeze({ outcome: value.outcome });
};
export const openLinkResult = outcome(['opened', 'cancelled']);
export const downloadResult = outcome(['started', 'cancelled']);

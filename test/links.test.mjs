import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createSDK, MiniAppError } from '../index.js';
import { isOpenLinkParams, isDownloadParams, MAX_FILE_NAME } from '../links.js';

const ORIGIN = 'https://mini.example.com';
const FILE = 'https://files.example.com/f/token';

// A native-shaped host: open_link_v1 and download_v1 answer as the test says.
function fixture({ capabilities = ['open_link_v1', 'download_v1'], gesture } = {}) {
  const launch = { result: 'LAUNCH_RESULT_READY', launch_id: 'launch', ready: {
    app_id: 'app', sub: 'pairwise', environment: 'ENVIRONMENT_LIVE', expires_at: new Date(Date.now() + 60000).toISOString(),
    web: { id_token: 'proof', allowed_origins: [ORIGIN], download_origins: ['https://files.example.com'] } } };
  const packets = [];
  let answer = packet => ({ version: 1, request_id: packet.request_id,
    result: { outcome: packet.method === 'open_link' ? 'opened' : 'started' } });
  const bridge = { capabilities,
    async request(packet) {
      packets.push(packet);
      if (packet.method === 'init') return { version: 1, request_id: packet.request_id, result: structuredClone(launch) };
      if (packet.method === 'close') return { version: 1, request_id: packet.request_id, result: {} };
      return answer(packet);
    } };
  const scope = { crypto: webcrypto, location: new URL(ORIGIN), __LinkMiniAppHost: bridge };
  scope.top = scope;
  if (gesture !== undefined) scope.navigator = { userActivation: { get isActive() { return gesture(); } } };
  return { scope, launch, packets, sdk: createSDK(scope), answer: fn => { answer = fn; } };
}

const sent = (packets, method) => packets.filter(packet => packet.method === method);

test('openLink sends the normalized address and returns only the outcome', async () => {
  const f = fixture();
  f.answer(packet => ({ version: 1, request_id: packet.request_id, result: { outcome: 'opened', browser: 'x' } }));
  const result = await f.sdk.openLink('https://GitHub.com/org/repo?tab=readme#top');
  assert.deepEqual(result, { outcome: 'opened' });
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(f.packets.map(packet => packet.method), ['init', 'open_link']);
  assert.deepEqual(sent(f.packets, 'open_link')[0].params, { url: 'https://github.com/org/repo?tab=readme#top' });
  f.answer(packet => ({ version: 1, request_id: packet.request_id, result: { outcome: 'cancelled' } }));
  assert.deepEqual(await f.sdk.openLink('https://linkm.me/miniapps/tracker'), { outcome: 'cancelled' });
});

test('downloadFile sends url and file_name and returns only the outcome', async () => {
  const f = fixture();
  const result = await f.sdk.downloadFile({ url: FILE, fileName: 'Résumé – May.pdf' });
  assert.deepEqual(result, { outcome: 'started' });
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(sent(f.packets, 'download_file')[0].params, { url: FILE, file_name: 'Résumé – May.pdf' });
  f.answer(packet => ({ version: 1, request_id: packet.request_id, result: { outcome: 'cancelled' } }));
  assert.deepEqual(await f.sdk.downloadFile({ url: FILE, fileName: 'notes' }), { outcome: 'cancelled' });
});

test('invalid addresses never reach the host', async () => {
  const f = fixture();
  await f.sdk.init();
  for (const url of [undefined, null, 42, '', '/relative', 'example.com', 'http://example.com/', 'javascript:alert(1)',
    'data:text/html,x', 'tel:+12025550123', 'mailto:a@example.com', 'https://user:pass@example.com/', 'https://user@example.com/',
    `https://example.com/${'a'.repeat(2048)}`, new URL('https://example.com/')]) {
    await assert.rejects(f.sdk.openLink(url), error => {
      assert.ok(error instanceof MiniAppError);
      assert.equal(error.code, 'INVALID_URL');
      return true;
    }, String(url));
  }
  assert.equal(sent(f.packets, 'open_link').length, 0);
  const longest = `https://example.com/${'a'.repeat(2048 - 'https://example.com/'.length)}`;
  await f.sdk.openLink(longest);
  assert.equal(sent(f.packets, 'open_link')[0].params.url, longest);
});

test('invalid download options never reach the host', async () => {
  const f = fixture();
  await f.sdk.init();
  for (const options of [undefined, null, FILE, [], {}, { url: FILE }, { fileName: 'a.pdf' }, { url: 'http://files.example.com/f', fileName: 'a.pdf' },
    { url: 'https://u:p@files.example.com/f', fileName: 'a.pdf' }, { url: FILE, fileName: '' }, { url: FILE, fileName: '   ' },
    { url: FILE, fileName: '.' }, { url: FILE, fileName: '..' }, { url: FILE, fileName: 'a/b.pdf' }, { url: FILE, fileName: 'a\\b.pdf' },
    { url: FILE, fileName: 'a\u0000.pdf' }, { url: FILE, fileName: 'a\n.pdf' }, { url: FILE, fileName: 'a\u0085.pdf' },
    { url: FILE, fileName: 'invoice‮fdp.exe' }, { url: FILE, fileName: 'a⁦.pdf' }, { url: FILE, fileName: '\uD800.pdf' },
    { url: FILE, fileName: 'a'.repeat(MAX_FILE_NAME + 1) }, { url: FILE, fileName: 7 },
    { url: FILE, fileName: 'a.pdf', mime: 'application/pdf' }]) {
    await assert.rejects(f.sdk.downloadFile(options), { code: 'INVALID_DOWNLOAD_REQUEST' }, JSON.stringify(options));
  }
  // Limits are inclusive; astral characters count once.
  await f.sdk.downloadFile({ url: FILE, fileName: '😀'.repeat(MAX_FILE_NAME) });
  assert.equal(sent(f.packets, 'download_file').length, 1);
});

test('installers and scripts are refused whatever the case or trailing dots', async () => {
  const f = fixture();
  await f.sdk.init();
  for (const fileName of ['app.apk', 'Setup.EXE', 'disk.dmg', 'tool.pkg', 'run.command', 'script.js', 'report.pdf.exe',
    'setup.exe.', 'setup.exe . ', 'mod.xapk', 'lib.jar', 'x.msi', 'x.bat', 'x.ps1', 'x.lnk', 'x.AppImage',
    'budget.XLSM', 'letter.docm', 'deck.pptm', 'addin.xlam']) {
    await assert.rejects(f.sdk.downloadFile({ url: FILE, fileName }), { code: 'INVALID_DOWNLOAD_REQUEST' }, fileName);
  }
  for (const fileName of ['report.pdf', 'archive.zip', 'photo.HEIC', 'exe', '.env', 'notes.txt', 'build.sh', 'data.json', 'apk.pdf',
    'budget.xlsx', 'letter.docx', 'deck.pptx']) {
    assert.deepEqual(await f.sdk.downloadFile({ url: FILE, fileName }), { outcome: 'started' }, fileName);
  }
});

test('without the capability nothing is sent', async () => {
  for (const capabilities of [[], ['share_v1'], null]) {
    const f = fixture({ capabilities });
    await f.sdk.init();
    assert.equal(f.sdk.supports('open_link_v1'), false);
    assert.equal(f.sdk.supports('download_v1'), false);
    await assert.rejects(f.sdk.openLink('https://example.com/'), { code: 'OPEN_LINK_NOT_SUPPORTED' });
    await assert.rejects(f.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { code: 'DOWNLOAD_NOT_SUPPORTED' });
    assert.deepEqual(f.packets.filter(packet => packet.method !== 'init'), []);
  }
  const onlyLinks = fixture({ capabilities: ['open_link_v1'] });
  assert.deepEqual(await onlyLinks.sdk.openLink('https://example.com/'), { outcome: 'opened' });
  await assert.rejects(onlyLinks.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { code: 'DOWNLOAD_NOT_SUPPORTED' });
});

test('one question per method at a time; methods do not block each other', async () => {
  const f = fixture({ capabilities: ['open_link_v1', 'download_v1', 'share_v1'] });
  await f.sdk.init();
  const resolvers = [];
  f.answer(packet => new Promise(r => { resolvers.push(() => r({ version: 1, request_id: packet.request_id,
    result: { outcome: ({ open_link: 'opened', download_file: 'started', share: 'shared' })[packet.method] } })); }));
  const link = f.sdk.openLink('https://example.com/');
  const file = f.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' });
  const share = f.sdk.share();
  await new Promise(r => setTimeout(r, 0));
  await assert.rejects(f.sdk.openLink('https://example.com/'), { code: 'OPEN_LINK_IN_PROGRESS' });
  await assert.rejects(f.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { code: 'DOWNLOAD_IN_PROGRESS' });
  await assert.rejects(f.sdk.share(), { code: 'SHARE_IN_PROGRESS' });
  for (const resolve of resolvers) resolve();
  assert.deepEqual(await Promise.all([link, file, share]), [{ outcome: 'opened' }, { outcome: 'started' }, { outcome: 'shared' }]);
  f.answer(packet => ({ version: 1, request_id: packet.request_id, result: { outcome: 'cancelled' } }));
  assert.deepEqual(await f.sdk.openLink('https://example.com/'), { outcome: 'cancelled' });
});

test('both require a user gesture where the browser reports one', async () => {
  let active = false;
  const f = fixture({ gesture: () => active });
  await f.sdk.init();
  await assert.rejects(f.sdk.openLink('https://example.com/'), { code: 'USER_GESTURE_REQUIRED' });
  await assert.rejects(f.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { code: 'USER_GESTURE_REQUIRED' });
  assert.deepEqual(f.packets.map(packet => packet.method), ['init']);
  active = true;
  assert.deepEqual(await f.sdk.openLink('https://example.com/'), { outcome: 'opened' });
  assert.deepEqual(await f.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { outcome: 'started' });
});

test('host errors keep their codes; malformed results do not reach the page', async () => {
  const calls = { open_link: sdk => sdk.openLink('https://example.com/'), download_file: sdk => sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }) };
  for (const [method, call] of Object.entries(calls)) {
    for (const code of ['INVALID_DOWNLOAD_REQUEST', 'INVALID_URL', 'DOWNLOAD_IN_PROGRESS', 'USER_GESTURE_REQUIRED', 'ACCESS_REVOKED', 'FUTURE_CODE']) {
      const f = fixture(); await f.sdk.init();
      f.answer(packet => ({ version: 1, request_id: packet.request_id, error: { code } }));
      await assert.rejects(call(f.sdk), { code }, `${method} ${code}`);
    }
    for (const result of [undefined, {}, { outcome: 'shared' }, { outcome: method === 'open_link' ? 'started' : 'opened' }, 'opened', []]) {
      const f = fixture(); await f.sdk.init();
      f.answer(packet => ({ version: 1, request_id: packet.request_id, result }));
      await assert.rejects(call(f.sdk), { code: 'INVALID_HOST_RESPONSE' }, `${method} ${JSON.stringify(result)}`);
    }
    const f = fixture(); await f.sdk.init();
    f.answer(() => Promise.reject(new Error('DOWNLOAD_IN_PROGRESS')));
    await assert.rejects(call(f.sdk), { code: 'DOWNLOAD_IN_PROGRESS' });
    f.answer(() => Promise.reject(new Error('private details')));
    await assert.rejects(call(f.sdk), { code: 'HOST_ERROR' });
  }
});

test('closing, a subframe or another account withholds the result', async () => {
  const closedNow = fixture(); await closedNow.sdk.init(); await closedNow.sdk.close();
  await assert.rejects(closedNow.sdk.openLink('https://example.com/'), { code: 'ACCESS_REVOKED' });
  await assert.rejects(closedNow.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { code: 'ACCESS_REVOKED' });

  const frame = fixture(); await frame.sdk.init(); frame.scope.top = {};
  await assert.rejects(frame.sdk.openLink('https://example.com/'), { code: 'NOT_MAIN_FRAME' });

  const swapped = fixture(); await swapped.sdk.init();
  swapped.answer(async packet => {
    swapped.launch.ready.sub = 'another-account';
    swapped.launch.launch_id = 'launch-2';
    await swapped.sdk.init();
    return { version: 1, request_id: packet.request_id, result: { outcome: 'started' } };
  });
  await assert.rejects(swapped.sdk.downloadFile({ url: FILE, fileName: 'a.pdf' }), { code: 'ACCESS_REVOKED' });
});

test('host adapters validate wire params with the same rules', () => {
  assert.equal(isOpenLinkParams({ url: 'https://example.com/a' }), true);
  for (const params of [undefined, null, [], {}, { url: 'https://Example.com/a' }, { url: 'http://example.com/' },
    { url: 'https://example.com/', extra: 1 }]) {
    assert.equal(isOpenLinkParams(params), false, JSON.stringify(params));
  }
  assert.equal(isDownloadParams({ url: FILE, file_name: 'a.pdf' }), true);
  for (const params of [undefined, {}, { url: FILE }, { url: FILE, fileName: 'a.pdf' }, { url: FILE, file_name: 'a.apk' },
    { url: FILE, file_name: 'a/b' }, { url: FILE, file_name: 'a.pdf', extra: 1 }]) {
    assert.equal(isDownloadParams(params), false, JSON.stringify(params));
  }
});

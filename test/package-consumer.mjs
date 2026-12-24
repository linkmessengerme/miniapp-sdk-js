// Runs outside this repository against the installed npm tarball.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import LinkMiniApp, { createSDK, MiniAppError } from '@link-apps/miniapp';
import { installBrowserHost } from '@link-apps/miniapp/browser-host';
import { installHeaderPreview } from '@link-apps/miniapp/preview';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

assert.equal(typeof LinkMiniApp.getUserInfo, 'function');
assert.equal(typeof LinkMiniApp.onBack, 'function');
assert.equal(LinkMiniApp.pay, undefined);
for (const method of ['setBackButton', 'setCloseConfirmation', 'setMenuItems', 'onMenuItem', 'onMinimize',
  'onRestore', 'minimize', 'setHeaderStyle', 'setFullscreen', 'setOrientation', 'getHeaderLayout', 'onHeaderLayoutChange',
  'setSoundControl', 'onSoundChange', 'isMuted', 'onPause', 'onResume', 'isPaused', 'onClosing', 'supports', 'getDevice', 'onDeviceChange', 'share', 'openLink', 'downloadFile', 'getLocation']) assert.equal(typeof LinkMiniApp[method], 'function');
assert.throws(() => createSDK({}).setBackButton('close'), { code: 'HEADER_NOT_SUPPORTED' });
assert.equal(createSDK({}).supports('header_v1'), false);
assert.equal(createSDK({}).getDevice(), null);
assert.deepEqual(createSDK({}).getHeaderLayout(), { height: 0, back: null, title: null, controls: null, free: null });
assert.deepEqual(createSDK({}).getInsets(), { headerHeight: 0, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, controls: { top: 0, right: 0, width: 0, height: 0 } });
assert.equal(installHeaderPreview({}), null);
assert.ok(existsSync(createRequire(import.meta.url).resolve('@link-apps/miniapp/ui.css')));
assert.equal(new MiniAppError('LINK_REQUIRED').code, 'LINK_REQUIRED');
assert.equal(installBrowserHost({ opener: null }, { hostOrigin: 'https://host.example' }), false);
const origin = 'https://mini.example';
const documentId = webcrypto.randomUUID();
let backListener, receiveAck;
const acknowledged = new Promise(resolve => { receiveAck = resolve; });
const scope = { crypto: webcrypto, location: new URL(origin),
  __LinkMiniAppHost: { capabilities: ['back_v1'], documentId,
    subscribeBack(listener) { backListener = listener; return () => { backListener = undefined; }; },
    ackBack: receiveAck,
    async request(packet) {
    return { version: 1, request_id: packet.request_id, result: packet.method === 'close' ? {} : {
      result: 'LAUNCH_RESULT_READY', launch_id: 'fixture-launch', ready: {
        app_id: 'fixture-app', sub: 'fixture-sub', environment: 'ENVIRONMENT_LIVE',
        expires_at: new Date(Date.now() + 60_000).toISOString(), scopes: ['profile'],
        access_token: `ma_${'x'.repeat(43)}`, web: { id_token: 'fixture.proof.signature', allowed_origins: [origin] },
      },
    } };
  } },
  async fetch(url, options) {
    assert.equal(url, 'https://api-sdk.linkmessenger.me/miniapps/v1/userinfo');
    assert.equal(options.headers.Authorization, `Bearer ma_${'x'.repeat(43)}`);
    const response = Response.json({ sub: 'fixture-sub', profile: { name: 'Package consumer' } });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  },
};
const sdk = createSDK(scope);
assert.deepEqual(await sdk.getUserInfo(), { sub: 'fixture-sub', name: 'Package consumer' });
let modal = true;
const off = sdk.onBack(() => { modal = false; return true; });
backListener({ version: 1, type: 'link-miniapp:back', document_id: documentId, event_id: 1 });
assert.deepEqual(await acknowledged, { version: 1, type: 'link-miniapp:back-ack', document_id: documentId, event_id: 1, action: 'handled' });
assert.equal(modal, false); off(); off();
await sdk.close();
await assert.rejects(sdk.getUserInfo(), { code: 'ACCESS_REVOKED' });
console.log('Installed ESM exports, UserInfo and Back event/ack passed.');

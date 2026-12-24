import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createSDK, MiniAppError } from '../index.js';
import { isLocationParams } from '../location.js';

const ORIGIN = 'https://mini.example.com';
const PLACE = { outcome: 'located', latitude: 37.95, longitude: 58.38, accuracy: 1000 };

// A native-shaped host: location_v1 answers with what the test sets.
function fixture({ capabilities = ['location_v1'], gesture } = {}) {
  const launch = { result: 'LAUNCH_RESULT_READY', launch_id: 'launch', ready: {
    app_id: 'app', sub: 'pairwise', environment: 'ENVIRONMENT_LIVE', expires_at: new Date(Date.now() + 60000).toISOString(),
    web: { id_token: 'proof', allowed_origins: [ORIGIN] } } };
  const packets = [];
  let answer = packet => ({ version: 1, request_id: packet.request_id, result: { ...PLACE } });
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
  return { scope, bridge, launch, packets, sdk: createSDK(scope), answer: fn => { answer = fn; } };
}

const asked = packets => packets.filter(packet => packet.method === 'location');
const reply = result => packet => ({ version: 1, request_id: packet.request_id, result });

test('getLocation sends no parameters and returns only the rounded place', async () => {
  const f = fixture();
  await f.sdk.init();
  assert.equal(f.sdk.supports('location_v1'), true);
  f.answer(reply({ ...PLACE, altitude: 219, speed: 3, precise: { latitude: 37.950123 } }));
  const result = await f.sdk.getLocation();
  assert.deepEqual(result, PLACE);
  assert.ok(Object.isFrozen(result));
  assert.deepEqual(asked(f.packets)[0].params, {});
});

test('a refusal and a missing fix are results, not errors', async () => {
  const f = fixture();
  await f.sdk.init();
  for (const outcome of ['denied', 'unavailable']) {
    f.answer(reply({ outcome, latitude: 37.95, reason: 'system' }));
    assert.deepEqual(await f.sdk.getLocation(), { outcome });
  }
});

test('getLocation initialises first and works without an explicit init()', async () => {
  const f = fixture();
  assert.deepEqual(await f.sdk.getLocation(), PLACE);
  assert.deepEqual(f.packets.map(packet => packet.method), ['init', 'location']);
});

test('the page cannot ask for more: options never reach the host', async () => {
  const f = fixture();
  await f.sdk.init();
  for (const args of [[null], [[]], ['fine'], [{ enableHighAccuracy: true }], [{}, {}]]) {
    await assert.rejects(f.sdk.getLocation(...args), error => {
      assert.ok(error instanceof MiniAppError);
      assert.equal(error.code, 'INVALID_LOCATION_REQUEST');
      return true;
    }, JSON.stringify(args));
  }
  assert.equal(asked(f.packets).length, 0);
  assert.equal(isLocationParams(undefined) && isLocationParams({}), true);
});

test('without location_v1 nothing is sent', async () => {
  for (const capabilities of [[], ['share_v1'], null]) {
    const f = fixture({ capabilities });
    await f.sdk.init();
    assert.equal(f.sdk.supports('location_v1'), false);
    await assert.rejects(f.sdk.getLocation(), { code: 'LOCATION_NOT_SUPPORTED' });
    assert.equal(asked(f.packets).length, 0);
  }
});

test('one request at a time, independent of a chat picker', async () => {
  const f = fixture({ capabilities: ['location_v1', 'share_v1'] });
  await f.sdk.init();
  let resolve;
  f.answer(packet => packet.method === 'share' ? reply({ outcome: 'cancelled' })(packet)
    : new Promise(r => { resolve = () => r(reply({ ...PLACE })(packet)); }));
  const first = f.sdk.getLocation();
  await new Promise(r => setTimeout(r, 0));
  await assert.rejects(f.sdk.getLocation(), { code: 'LOCATION_IN_PROGRESS' });
  assert.deepEqual(await f.sdk.share(), { outcome: 'cancelled' });
  resolve();
  assert.deepEqual(await first, PLACE);
  f.answer(reply({ outcome: 'denied' }));
  assert.deepEqual(await f.sdk.getLocation(), { outcome: 'denied' });
});

test('getLocation requires a user gesture where the browser reports one', async () => {
  let active = false;
  const f = fixture({ gesture: () => active });
  await f.sdk.init();
  await assert.rejects(f.sdk.getLocation(), { code: 'USER_GESTURE_REQUIRED' });
  assert.equal(asked(f.packets).length, 0);
  active = true;
  assert.deepEqual(await f.sdk.getLocation(), PLACE);
});

test('host errors keep their codes; malformed places do not reach the page', async () => {
  for (const code of ['LOCATION_IN_PROGRESS', 'USER_GESTURE_REQUIRED', 'LOCATION_NOT_SUPPORTED', 'ACCESS_REVOKED', 'FUTURE_CODE']) {
    const f = fixture(); await f.sdk.init();
    f.answer(packet => ({ version: 1, request_id: packet.request_id, error: { code } }));
    await assert.rejects(f.sdk.getLocation(), { code });
  }
  for (const result of [undefined, {}, [], 'located', { outcome: 'located' }, { ...PLACE, latitude: '37.95' }, { ...PLACE, latitude: 90.01 },
    { ...PLACE, longitude: -180.01 }, { ...PLACE, longitude: NaN }, { ...PLACE, accuracy: 999 }, { ...PLACE, accuracy: 1000.5 },
    { ...PLACE, accuracy: 100001 }, { ...PLACE, accuracy: undefined }, { ...PLACE, outcome: 'found' }]) {
    const f = fixture(); await f.sdk.init();
    f.answer(reply(result));
    await assert.rejects(f.sdk.getLocation(), { code: 'INVALID_HOST_RESPONSE' }, JSON.stringify(result));
  }
  const f = fixture(); await f.sdk.init();
  f.answer(() => Promise.reject(new Error('LOCATION_IN_PROGRESS')));
  await assert.rejects(f.sdk.getLocation(), { code: 'LOCATION_IN_PROGRESS' });
  f.answer(() => Promise.reject(new Error('37.950123, 58.383391')));
  await assert.rejects(f.sdk.getLocation(), { code: 'HOST_ERROR' });
});

test('closing, a subframe or another account withholds the place', async () => {
  const closedNow = fixture(); await closedNow.sdk.init(); await closedNow.sdk.close();
  await assert.rejects(closedNow.sdk.getLocation(), { code: 'ACCESS_REVOKED' });

  const frame = fixture(); await frame.sdk.init(); frame.scope.top = {};
  await assert.rejects(frame.sdk.getLocation(), { code: 'NOT_MAIN_FRAME' });

  const during = fixture(); await during.sdk.init();
  during.answer(packet => during.sdk.close().then(() => reply({ ...PLACE })(packet)));
  await assert.rejects(during.sdk.getLocation(), { code: 'ACCESS_REVOKED' });

  const swapped = fixture(); await swapped.sdk.init();
  swapped.answer(async packet => {
    swapped.launch.ready.sub = 'another-account';
    swapped.launch.launch_id = 'launch-2';
    await swapped.sdk.init();
    return reply({ ...PLACE })(packet);
  });
  await assert.rejects(swapped.sdk.getLocation(), { code: 'ACCESS_REVOKED' });
});

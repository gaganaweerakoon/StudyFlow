import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAndroid, type Installation } from './androidRelease';
const build: Installation = {
  packageName: 'test.phone',
  versionName: '2',
  versionCode: 5,
  channel: 'preview',
  origin: 'https://mobile.example.org',
  sdk: 35,
};
const next = {
  platform: 'android',
  channel: 'preview',
  packageName: 'test.phone',
  versionName: '3',
  versionCode: 6,
  minSdk: 26,
  notes: 'Changes',
  store: 'https://play.google.com/store/apps/details?id=test.phone',
};
test('only an eligible Play release for this installation is offered', async () => {
  const requests: string[] = [];
  const check = async (patch: object | string, device = build, online = true) =>
    (
      await checkAndroid(device, online, async (url, options) => {
        requests.push(String(url));
        assert.equal(options?.redirect, 'error');
        assert.equal(options?.credentials, 'omit');
        if (patch === 'fail') throw Error();
        return new Response(
          typeof patch === 'string'
            ? patch
            : JSON.stringify({ ...next, ...patch }),
        );
      })
    ).state;
  assert.equal(await check({}, { ...build, origin: '' }), 'unavailable');
  assert.equal(await check({}, build, false), 'offline');
  for (const origin of [
    'http://untrusted',
    'https://github.com',
    'https://host/latest.json',
    'https://user@host',
  ])
    assert.equal(await check({}, { ...build, origin }), 'invalid');
  assert.deepEqual(requests, []);
  assert.equal(await check({}), 'available');
  for (const versionCode of [4, 5])
    assert.equal(await check({ versionCode }), 'current');
  for (const bad of [
    '{',
    { platform: 'windows' },
    { channel: 'production' },
    { minSdk: 36 },
    { packageName: 'other' },
    { versionCode: '9' },
    { versionCode: -1 },
    { notes: null },
    { store: 'https://evil.test' },
  ])
    assert.equal(await check(bad), 'invalid');
  assert.equal(await check('fail'), 'error');
  assert.deepEqual(
    [...new Set(requests)],
    ['https://mobile.example.org/android/preview.json'],
  );
});

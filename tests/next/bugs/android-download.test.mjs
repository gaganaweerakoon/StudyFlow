import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import jsQR from 'jsqr';
import { bundled, resolveAndroidDownload } from '../../../src/updater/AndroidDownloadCard.tsx';

test('both offline codes actually decode to the published standard APK', () => {
  for (const root of ['public', '.studyflow-preview/public']) {
    const svg = readFileSync(root + bundled.qr);
    const { pixels, width, height } = new Resvg(svg, { fitTo: { mode: 'width', value: 196 } }).render();
    assert.equal(jsQR(new Uint8ClampedArray(pixels), width, height)?.data,
      'https://github.com/gaganaweerakoon/StudyFlow/releases/download/android-v11/StudyFlow-Android.apk');
  }
});

test('catalog keeps one build and QR together and fails back without a network request offline', async t => {
  const qr = 'data:image/svg+xml;base64,PHN2Zy8+';
  const valid = { build: 101, qr };
  let reply = valid;
  const calls = [];
  const globals = Object.getOwnPropertyDescriptors(globalThis);
  t.after(() => {
    for (const name of ['window', 'isTauri', 'navigator']) {
      if (globals[name]) Object.defineProperty(globalThis, name, globals[name]);
      else delete globalThis[name];
    }
  });
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async command => {
    calls.push(command);
    if (reply instanceof Error) throw reply;
    return reply;
  } } };
  globalThis.isTauri = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
  assert.deepEqual(await resolveAndroidDownload(), bundled);
  assert.equal(calls.length, 0);
  navigator.onLine = true;
  assert.deepEqual(await resolveAndroidDownload(), valid);
  assert.deepEqual(calls, ['latest_standard_android']);
  for (reply of [null, new Error('offline'), {build: 10, qr}, {build: '101', qr},
    {build: 102, qr: 'https://example.org/qr.svg'}]) {
    assert.deepEqual(await resolveAndroidDownload(), bundled);
  }
});

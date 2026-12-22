// A fresh, offline debug emulator is mandatory. Never clear or replace a profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { statSync } from 'node:fs';
import { attach } from '../webview.mjs';
import { populate, probe, validate } from './recovery.mjs';

const serial = process.env.ANDROID_SERIAL;
assert.match(serial || '', /^emulator-\d+$/, 'Specify a disposable Android emulator');
const pkg = 'io.github.gaganaweerakoon.studyflow.mobilepreview4';
const apk = process.argv[2];
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8' }).trim();
const shell = (...args) => adb('shell', ...args);
assert.ok(['ro.boot.qemu','ro.kernel.qemu'].some(key => shell('getprop', key) === '1'));
assert.equal(shell('settings', 'get', 'global', 'airplane_mode_on'), '1');
assert.equal(shell('settings', 'get', 'global', 'wifi_on'), '0');
assert.equal(shell('pm', 'list', 'packages', pkg), '', 'Use a fresh emulator');
const info = execFileSync('aapt', ['dump', 'badging', apk], { encoding: 'utf8' });
assert.ok(info.includes("package: name='" + pkg + "'") && info.includes('application-debuggable'));
console.log({ apkBytes: statSync(apk).size, model: shell('getprop', 'ro.product.model'),
  android: shell('getprop', 'ro.build.version.release'), ram: shell('head', '-1', '/proc/meminfo'),
  webview: shell('dumpsys', 'webviewupdate').split('\n').find(line => line.includes('Current WebView')) });
adb('install', apk);
let port, phone;
function disconnect() {
  phone?.close();
  phone = undefined;
  if (port) adb('forward', '--remove', 'tcp:' + port);
  port = undefined;
}
async function connect(selector) {
  const pid = shell('pidof', pkg);
  assert.match(pid, /^\d+$/);
  port = Number(adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid));
  for (let i = 0; i < 60 && !phone; i++) {
    try { phone = await attach(port); } catch { await sleep(250); }
  }
  assert.ok(phone, 'Debug WebView did not attach');
  await phone.wait('!!document.querySelector(' + JSON.stringify(selector) + ')', selector);
}
async function start(selector) {
  const begin = performance.now();
  const log = shell('am', 'start', '-W', '-n', pkg + '/io.github.gaganaweerakoon.studyflow.MainActivity');
  assert.match(log, /Status: ok/);
  await connect(selector);
  console.log({ selector, hostMsIncludingAdbAndAttach: Math.round(performance.now() - begin), log });
}
try {
  await start('#intro .option');
  await phone.run('(' + populate + ')()');
  const expected = await phone.run(probe);
  validate(expected);
  disconnect();
  shell('am', 'force-stop', pkg);
  await start('.home-day button');
  assert.deepEqual(await phone.run(probe), expected);
  console.log('Offline force-stop and restart passed.');
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const tab = tabs.find(t => t.url.startsWith('https://appassets.androidplatform.net/'));
  assert.ok(tab);
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { socket.onopen = ok; socket.onerror = fail; });
  socket.send(JSON.stringify({ id: 1, method: 'Page.crash' }));
  let button;
  for (let i = 0; i < 10 && !button; i++) {
    await sleep(500);
    const xml = shell('uiautomator', 'dump', '/dev/tty');
    button = xml.match(/text="Reopen StudyFlow"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  }
  socket.close();
  assert.ok(button, 'Expected the native WebView recovery screen');
  disconnect();
  const [x, y, right, bottom] = button.slice(1).map(Number);
  shell('input', 'tap', String((x + right) >> 1), String((y + bottom) >> 1));
  await sleep(500);
  await connect('.home-day button');
  assert.deepEqual(await phone.run(probe), expected);
  console.log('Native renderer recovery preserved task, draft, file, timer, opt-out and journal.');
  console.log(shell('dumpsys', 'meminfo', pkg).split('\n').filter(l => /TOTAL PSS|TOTAL RSS/.test(l)));
} finally { disconnect(); }

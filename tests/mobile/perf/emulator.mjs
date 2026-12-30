// A fresh, offline debug emulator is mandatory. Never clear or replace a profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { statSync } from 'node:fs';
import { attach } from '../webview.mjs';
import { populate, probe, validate } from './recovery.mjs';

import { firstNavigation, summary } from './launch.mjs';

const runs = Number(process.env.RUNS || 10);
assert.ok(Number.isInteger(runs) && runs > 0 && runs <= 100);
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
console.log({ emulator: true, revision: execFileSync('git', ['rev-parse','HEAD'], { encoding: 'utf8' }).trim(),
  display: shell('dumpsys','display').split('\n').find(line => line.includes('DisplayDeviceInfo')),
  apkBytes: statSync(apk).size, model: shell('getprop', 'ro.product.model'),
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
  await phone.run(`(async () => {
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      const element = document.querySelector(${JSON.stringify(selector)});
      if (element?.offsetWidth && !element.disabled) return true;
    } while (performance.now() - start < 15000);
    throw Error('No actionable control');
  })()`);
}
async function start(selector) {
  const begin = performance.now();
  const log = shell('am', 'start', '-W', '-n', pkg + '/io.github.gaganaweerakoon.studyflow.MainActivity');
  assert.match(log, /Status: ok/);
  await connect(selector);
  const hostMs = Math.round(performance.now() - begin);
  console.log({ selector, hostMsIncludingAdbAndAttach: hostMs, log });
  return hostMs;
}
async function launches(dataset, expected) {
  const home = [], tasks = [], notes = [];
  for (let i = 0; i < runs; i++) {
    disconnect();
    shell('am', 'force-stop', pkg);
    home.push(await start('main[data-page=Today] button'));
    const result = await phone.run('(' + firstNavigation + ')()');
    tasks.push(result.tasks);
    notes.push(result.notes);
    if (expected) assert.deepEqual(await phone.run(probe), expected);
  }
  console.log(JSON.stringify({ dataset, homeIncludingAdbMs: summary(home),
    firstTasksMs: summary(tasks), firstNotesMs: summary(notes) }));
}
try {
  await start('#intro .option');
  await phone.click('Continue without pairing');
  await phone.click('Skip for now');
  await phone.wait("!!document.querySelector('main[data-page=Today] button')", 'independent Home');
  await launches('empty');
  await phone.run('(' + populate + ')(false)');
  const expected = await phone.run(probe);
  validate(expected);
  await launches('one task, active focus and draft with text attachment', expected);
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
  await connect('main[data-page=Today] button');
  assert.deepEqual(await phone.run(probe), expected);
  console.log('Native renderer recovery preserved task, draft, file, timer, opt-out and journal.');
  console.log(shell('dumpsys', 'meminfo', pkg).split('\n').filter(l => /TOTAL PSS|TOTAL RSS/.test(l)));
} finally { disconnect(); }

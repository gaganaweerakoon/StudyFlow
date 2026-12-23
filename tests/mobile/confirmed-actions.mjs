// Production Android assets, real IndexedDB and simulated bridge availability.
import assert from 'node:assert/strict';
import { fixture, origin } from './perf/fixture.mjs';
import readPhone from './perf/read-phone.cjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium'});
try {
  const page = await fixture(browser, 1, 0);
  page.setDefaultTimeout(30000);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('studyflow-standalone');
    request.onsuccess = () => {
      const tx = request.result.transaction('phone', 'readwrite');
      const store = tx.objectStore('phone');
      const read = store.get('data');
      read.onsuccess = () => {
        const data = read.result;
        data.lan = {peer:'offline-fixture',at:1,paused:true,phone:{},pc:{}};
        data.logs.push({id:'incoming', title:'Offline timer', subject:'', task:'', ms:60000,
          date:'2026-10-01', rating:0, handoff:{to:'android',remainingMs:120000}});
        store.put(data, 'data');
      };
      tx.oncomplete = () => { request.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await page.addInitScript(() => {
    window.StudyFlowLan = {request(id) {
      dispatchEvent(new CustomEvent('studyflow-workspace', {detail:{id}}));
    }};
    window.saved = 0;
    addEventListener('studyflow-lan-saved', () => window.saved++);
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value,key) {
      if (window.full && key === 'revision') throw new DOMException('Full','QuotaExceededError');
      return put.call(this,value,key);
    };
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (key === 'phone.welcome') throw new DOMException('Full','QuotaExceededError');
      return write.call(this,key,value);
    };
  });
  const click = name => page.getByRole('button',{name,exact:typeof name === 'string'}).first().click();
  const full = value => page.evaluate(value => { window.full = value; }, value);
  const state = () => page.evaluate(readPhone);
  await page.goto(origin);
  await click('Continue without pairing');
  await full(true);
  await click('Skip for now');
  await page.getByRole('alert').waitFor();
  await full(false);
  await click('Skip for now');
  await page.waitForSelector('.home-day');
  await page.reload();
  await page.waitForSelector('.home-day');
  assert.equal(await page.evaluate(() => localStorage.getItem('phone.welcome')), null);
  await click('Focus');
  await full(true);
  await click(/Continue from Windows/);
  await page.getByText(/Change not applied/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Resume'}).count(),0);
  assert.equal(await page.evaluate(() => window.saved), 0);
  const failed = await state();
  assert.equal(failed.timer, null);
  assert.equal(failed.logs[0].handoff.to, 'android');
  assert.equal(failed.lanClaims, undefined);
  await full(false);
  await click(/Continue from Windows/);
  await page.getByRole('button',{name:'Resume',exact:true}).waitFor();
  const taken = await state();
  assert.deepEqual(taken.lanClaims, ['incoming']);
  assert.equal(taken.timer.mode,'paused');
  assert.equal(taken.logs[0].handoff, undefined);
  await click('Resume');
  const send = page.getByRole('button',{name:/Finish here and hand off/});
  await page.waitForFunction(() => [...document.querySelectorAll('button')]
    .some(b => b.textContent.includes('Finish here and hand off') && !b.disabled));
  await full(true);
  page.once('dialog', d => d.accept());
  await send.click();
  await page.getByText(/Change not applied/).waitFor();
  assert.equal((await state()).timer.mode, 'focus');
  await full(false);
  page.once('dialog', d => d.accept());
  await send.click();
  await page.getByRole('button',{name:'Start focus',exact:true}).waitFor();
  await page.reload();
  const sent = await state();
  assert.equal(sent.timer, null);
  assert.equal(sent.logs.length, 2);
  assert.equal(sent.logs[0].handoff.to,'windows');
  assert.deepEqual(sent.lanClaims,['incoming']);
  await click('More');
  await click('Settings');
  await page.getByLabel('Settings section').selectOption({label:'Data & Backup'});
  await page.getByText('Reset Data',{exact:true}).click();
  await page.getByLabel(/^Tasks \(1\)/).check();
  await full(true);
  page.once('dialog', d => d.accept());
  await click('Delete selected data');
  await page.getByText(/Reset cancelled/).waitFor();
  assert.equal((await state()).tasks.length, 1);
  assert.equal(await page.getByText(/Removed the selected records/).count(), 0);
  console.log('Confirmed setup, timer claims and handoff, failed reset, saved-event gating and restart.');
} finally { await browser.close(); }

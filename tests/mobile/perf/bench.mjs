// Serve the production Android web build on loopback. No native bridge.
import { readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fixture, origin } from './fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
const runs = Number(process.env.RUNS || 10);
const root = 'android/build/web/';
const files = readdirSync(root, { recursive: true }).filter(f => statSync(root + f).isFile());
const bytes = regex => files.filter(f => regex.test(f)).reduce((n, f) => n + statSync(root + f).size, 0);
console.log(JSON.stringify({ revision: execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim(),
  chromium: browser.version(), runs, web: bytes(/./), entry: bytes(/assets\/index-[^/]+\.js$/),
  ttf: bytes(/\.ttf$/), woff: bytes(/\.woff$/), woff2: bytes(/\.woff2$/) }));

function stats(values) {
  values.sort((a,b) => a-b);
  const rank = p => values[Math.ceil(p * values.length) - 1];
  return { n: values.length, median: +((rank(.5) + values[Math.floor(values.length/2)]) / 2).toFixed(2),
    p95: +rank(.95).toFixed(2) };
}
try {
  for (const [tasks, mib] of [[0,0], [1000,0], [1000,8]]) {
    const page = await fixture(browser, tasks, mib);
    await page.addInitScript(() => {
      window.ready = selector => new Promise(resolve => {
        const check = () => {
          const target = document.querySelector(selector);
          if (target?.offsetWidth && !target.disabled) resolve(performance.now());
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      window.home = window.ready('main[data-page=Today] button');
      // Record references only. Calculate logical payloads outside the timed section.
      window.writes = [];
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, key) {
        window.writes.push([key, value]);
        return put.call(this, value, key);
      };
      window.measureSave = action => new Promise((resolve, reject) => {
        const limit = setTimeout(() => reject(Error('No durable save')), 10000);
        const start = performance.now();
        window.addEventListener('studyflow-lan-saved', () => {
          clearTimeout(limit);
          resolve(performance.now() - start);
        }, { once: true });
        action();
      });
      window.payload = () => {
        let blobs = 0;
        const writes = window.writes.splice(0);
        const json = writes.reduce((sum, [, value]) => sum + new TextEncoder().encode(
          JSON.stringify(value, (_, v) => {
            if (v instanceof Blob) blobs += v.size;
            return v;
          })).length, 0);
        return { puts: writes.length, json, blobs };
      };
    });
    await page.goto(origin);
    await page.evaluate(() => window.home);
    const launch = [], nav = [];
    for (let i = 0; i < runs; i++) {
      await page.reload();
      launch.push(await page.evaluate(() => window.home));
      nav.push(await page.evaluate(async () => {
        const start = performance.now();
        document.querySelector('nav [data-route="Tasks"]').click();
        return await window.ready('main[data-page="Tasks"] input') - start;
      }));
    }
    const result = { tasks, mib, reloadMs: stats(launch), tasksMs: stats(nav) };
    if (tasks) {
      const task = await page.evaluate(async runs => {
        window.writes.length = 0;
        const times = [];
        for (let i = 0; i < runs; i++) {
          times.push(await window.measureSave(() =>
            document.querySelector('main[data-page="Tasks"] [role=checkbox][aria-checked=false]').click()));
        }
        return { times, payload: window.payload() };
      }, runs);
      const button = name => page.getByRole('button', { name, exact: true });
      await button('More').click();
      await button('Notes').click();
      await button('Resume draft · Typing').click();
      const note = await page.locator('textarea.writing').evaluate(async input => {
        const times = [], handlers = [];
        window.writes.length = 0;
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        for (let i = 0; i < 40; i++) {
          times.push(await window.measureSave(() => {
            const start = performance.now();
            set.call(input, input.value + 'a');
            input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'a' }));
            handlers.push(performance.now() - start);
          }));
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return { times, handlers, payload: window.payload() };
      });
      Object.assign(result, { taskSaveMs: stats(task.times), taskWrites: task.payload,
        draftSaveMs: stats(note.times), inputHandlerMs: stats(note.handlers), draftWrites: note.payload });
    }
    console.log(JSON.stringify(result));
    await page.context().close();
  }
} finally {
  await browser.close();
}
